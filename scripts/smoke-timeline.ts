/**
 * Smoke: postęp liczony ze zdarzeń ComfyUI (bez GPU).
 *
 *   npx --yes tsx scripts/smoke-timeline.ts
 */
import { jobTiming, laptopStart } from "../src/lib/studio/job-timing";
import { generateBodySchema } from "../src/lib/studio/schemas";
import { applyInit, applyState, buildPlan, describeWork, JobTracker, timelineView, type Graph } from "../src/lib/studio/timeline";
import { addSamples, estimate, type Timings } from "../src/lib/studio/timings";
import { buildWorkflow } from "../src/lib/studio/workflow-builder";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const graphOf = async (body: object) => (await buildWorkflow(generateBodySchema.parse(body))).workflow as Graph;
const state = (nodes: Record<string, [string, number, number]>) => ({
  type: "progress_state",
  data: { nodes: Object.fromEntries(Object.entries(nodes).map(([id, [s, value, max]]) => [id, { state: s, value, max }])) },
});

async function main() {
  const t2v = await graphOf({ kind: "video", prompt: "x", videoEngine: "ltx", durationSec: 5 });
  const stages = new Set(buildPlan(t2v).map((n) => n.stage));
  assert(stages.has("expand") && stages.has("sample2") && !stages.has("start"), "ltx: etapy");
  assert(describeWork(t2v).size === "576x384x121x1", `ltx: rozmiar ${describeWork(t2v).size}`);
  const literal = buildPlan(await graphOf({ kind: "video", prompt: "x", videoEngine: "ltx", upsample: false }));
  assert(!literal.some((n) => n.stage === "expand"), "ltx: bez rozwijania nie ma etapu");
  const wan = buildPlan(await graphOf({ kind: "video", prompt: "x", videoEngine: "wan", startImage: "a.png" }));
  assert(wan.filter((n) => n.stage === "sample" || n.stage === "sample2").map((n) => n.id).join() === "3,61", "wan: kolejność etapów");

  const graph = await graphOf({ kind: "image", prompt: "x", model: "moss" });
  const nodes = buildPlan(graph);
  // Jedno zadanie: model 2 s, opis 1 s, 25 kroków (pierwszy 3 s, dalej po 0,5 s), dekodowanie 1 s.
  const play = (timings: Timings) => {
    const job = new JobTracker("p");
    let live = applyInit(null, { promptId: "p", video: false, nodes, estimates: estimate(timings, graph, nodes) });
    const views: { t: number; percent: number | null; left: number | null; step: number | null }[] = [];
    const at = (t: number, msg: Parameters<JobTracker["handle"]>[0]) => {
      job.handle(msg, t);
      live = applyState(live, job.snapshot(t), t);
      const v = timelineView(live, t);
      views.push({ t, percent: v.percent, left: v.remainingMs, step: v.active?.step ?? null });
    };
    const done: Record<string, [string, number, number]> = {};
    let t = 1000;
    at(t, { type: "execution_start" });
    at(t, { type: "execution_cached", data: { nodes: ["2"] } });
    const run = (id: string, ms: number) => {
      at(t, state({ ...done, [id]: ["running", 0, 1] }));
      t += ms;
      done[id] = ["finished", 1, 1];
      at(t, state(done));
    };
    run("1", 2000); run("3", 10); run("4", 1000); run("5", 10); run("6", 10);
    at(t, state({ ...done, 7: ["running", 0, 25] }));
    for (let k = 1; k <= 25; k += 1) {
      t += k === 1 ? 3000 : 500;
      at(t, state({ ...done, 7: ["running", k, 25] }));
    }
    done["7"] = ["finished", 25, 25];
    at(t, state(done));
    run("8", 1000); run("9", 100);
    at(t, { type: "execution_success" });
    return { job, views, end: t };
  };

  const empty: Timings = { version: 1, profiles: {} };
  const first = play(empty);
  assert(first.views.slice(0, -1).every((v) => v.percent === null), "pierwszy raz: żadnego zgadywanego procentu");
  assert(first.job.samples["7"]?.join() === "15000,3000,500", `pomiar kroków ${first.job.samples["7"]}`);
  assert(first.job.samples["2"] === undefined, "z pamięci: bez pomiaru");

  const learned = addSamples(empty, graph, first.job.samples, 1);
  const second = play(learned);
  // Tekst (węzeł 2) nigdy nie był liczony, więc dopiero lista „z pamięci” domyka procent.
  const views = second.views.slice(1);
  views.reduce((prev, v) => {
    assert(v.percent !== null && v.percent >= prev, `procent się cofa przy ${v.t}`);
    return v.percent;
  }, 0);
  for (const v of views) assert(Math.abs(v.left! - (second.end - v.t)) <= 600, `zostało ${v.left} zamiast ${second.end - v.t}`);

  const big = await graphOf({ kind: "image", prompt: "x", model: "moss", width: 2048, height: 1024 });
  const scaled = estimate(learned, big, buildPlan(big));
  assert(scaled["7"]!.step === 1000 && scaled["1"]!.ms === 2000, "inny rozmiar: skalujemy tylko liczenie");

  // Paski etapów: szacunek nie wyprzedza następnego kroku.
  const bars = new JobTracker("p");
  bars.handle({ type: "execution_start" }, 0);
  bars.handle(state({ 7: ["running", 0, 25] }), 0);
  bars.handle(state({ 7: ["running", 1, 25] }), 3000);
  const barLive = applyState(applyInit(null, { promptId: "p", video: false, nodes, estimates: estimate(learned, graph, nodes) }), bars.snapshot(3000), 3000);
  const bar = timelineView(barLive, 60_000).active!;
  assert(Math.abs(bar.confirmed - 0.2) < 0.001 && bar.expected! > 0.2 && bar.expected! < 3500 / 15000, `pasek etapu ${bar.confirmed} ${bar.expected}`);

  // Podsumowanie: zmierzone etapy, kolejka i odbiór dają razem dokładnie całość.
  const finished = new JobTracker("p");
  finished.handle({ type: "execution_start" }, 5000);
  let last = applyInit(null, { promptId: "p", video: false, nodes, estimates: {} });
  const log = (t: number, s: Parameters<typeof state>[0]) => {
    finished.handle(state(s), t);
    last = applyState(last, finished.snapshot(t), t);
  };
  const ok: [string, number, number] = ["finished", 1, 1];
  log(5000, { 1: ["running", 0, 1] });
  const laptopAt = laptopStart(last);
  const all = Object.fromEntries(nodes.map((n) => [n.id, ok]));
  log(7000, { 1: ok, 7: ["running", 0, 25] });
  log(12_000, all);
  const timing = jobTiming([last], 1, 1000, laptopAt, 13_500)!;
  const sum = timing.rows.reduce((a, r) => a + (r.ms ?? 0), 0);
  assert(laptopAt === 5000 && timing.totalMs === 12_500, `podsumowanie: całość ${timing.totalMs}`);
  assert(timing.rows[0]!.ms === 4000, "podsumowanie: kolejka");
  assert(timing.rows.some((r) => r.label === "Tworzenie obrazu" && r.ms === 5000), "podsumowanie: etap");
  assert(sum === timing.totalMs, `podsumowanie: suma ${sum}`);
  assert(jobTiming([last], 1, null, laptopAt, 13_500)!.totalMs === null, "podsumowanie: bez początku nie ma całości");

  // Dołączenie w trakcie: kroki tak, procent nie.
  const late = new JobTracker("p");
  late.handle(state({ 1: ["finished", 1, 1], 7: ["running", 5, 25] }), 0);
  const joined = applyState(applyInit(null, { promptId: "p", video: false, nodes, estimates: estimate(learned, graph, nodes) }), late.snapshot(0), 0);
  const view = timelineView(joined, 0);
  assert(view.percent === null && view.active?.step === 5, "dołączenie w trakcie");
  console.log(JSON.stringify({ ok: true, end: views.at(-1) }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
