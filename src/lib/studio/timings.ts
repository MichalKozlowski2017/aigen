import { getComfyUrlAsync } from "./config";
import {
  describeWork,
  type Estimates,
  type Graph,
  type NodeEstimate,
  type PlanNode,
  type Sample,
} from "./timeline";

/**
 * Zmierzone czasy węzłów z poprzednich zadań. Plik leży na laptopie
 * (ComfyUI /userdata), więc wszystkie urządzenia korzystają z tych samych pomiarów.
 */
const FILE = "aigen-timings.json";
const KEEP_SAMPLES = 5;
const KEEP_PROFILES = 60;

type Profile = { model: string; work: number; at: number; nodes: Record<string, Sample[]> };
export type Timings = { version: 1; profiles: Record<string, Profile> };

async function request(init?: RequestInit): Promise<Response> {
  const base = (await getComfyUrlAsync()).replace(/\/$/, "");
  return fetch(`${base}/userdata/${FILE}${init ? "?overwrite=true" : ""}`, {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(6_000),
  });
}

export async function loadTimings(): Promise<Timings> {
  const res = await request();
  if (res.status === 404) return { version: 1, profiles: {} };
  if (!res.ok) throw new Error(`Czasy etapów: HTTP ${res.status}`);
  const data = (await res.json()) as Partial<Timings>;
  return { version: 1, profiles: data.version === 1 && data.profiles ? data.profiles : {} };
}

export function addSamples(timings: Timings, graph: Graph, samples: Record<string, Sample>, now: number): Timings {
  const { model, size, work } = describeWork(graph);
  const key = `${model}|${size}`;
  const nodes = { ...timings.profiles[key]?.nodes };
  for (const [id, sample] of Object.entries(samples)) {
    nodes[id] = [...(nodes[id] ?? []), sample].slice(-KEEP_SAMPLES);
  }
  const all = Object.entries({ ...timings.profiles, [key]: { model, work, at: now, nodes } });
  all.sort((a, b) => b[1].at - a[1].at);
  return { version: 1, profiles: Object.fromEntries(all.slice(0, KEEP_PROFILES)) };
}

export async function recordTimings(graph: Graph, samples: Record<string, Sample>): Promise<void> {
  if (Object.keys(samples).length === 0) return;
  const next = addSamples(await loadTimings(), graph, samples, Date.now());
  const res = await request({ method: "POST", body: JSON.stringify(next) });
  if (!res.ok) throw new Error(`Czasy etapów: HTTP ${res.status}`);
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function summarize(samples: Sample[], scale: number): NodeEstimate {
  const pick = (i: 0 | 1 | 2) => samples.map((s) => s[i]).filter((v): v is number => v !== undefined);
  const est: NodeEstimate = { ms: Math.round(median(pick(0)) * scale) };
  if (pick(1).length > 0) est.first = Math.round(median(pick(1)) * scale);
  if (pick(2).length > 0) est.step = Math.round(median(pick(2)) * scale);
  return est;
}

/** Czas zależny od liczby pikseli i klatek przeliczamy, gdy znamy tylko inny rozmiar. */
const SCALES = new Set(["sample", "sample2", "upscale", "audio", "decode", "save"]);

export function estimate(timings: Timings, graph: Graph, plan: PlanNode[]): Estimates {
  const { model, size, work } = describeWork(graph);
  const exact = timings.profiles[`${model}|${size}`];
  const others = Object.values(timings.profiles)
    .filter((p) => p.model === model && p !== exact)
    .sort((a, b) => Math.abs(Math.log(a.work / work)) - Math.abs(Math.log(b.work / work)));
  const out: Estimates = {};
  for (const { id, stage } of plan) {
    const own = exact?.nodes[id];
    if (own?.length) {
      out[id] = summarize(own, 1);
      continue;
    }
    const near = others.find((p) => p.nodes[id]?.length);
    if (near) out[id] = summarize(near.nodes[id]!, stage && SCALES.has(stage) ? work / near.work : 1);
  }
  return out;
}
