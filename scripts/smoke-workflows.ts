/**
 * Smoke: buduje workflow każdego silnika Comfy (FLUX 3, MOSS, Flux.2, LTX-2.5, Wan 2.2)
 * i sprawdza, że nie zostały placeholdery {{…}} ani stare modele.
 *
 *   npx --yes tsx scripts/smoke-workflows.ts
 */
import { generateBodySchema } from "../src/lib/studio/schemas";
import { buildWorkflow, planVideo } from "../src/lib/studio/workflow-builder";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const LEGACY = /sd_xl|realvis|svd_xt|v1-5-pruned|wan2\.1_i2v|ltx-video-2b|ltxv-13b|codeformer|clip_vision_h/i;

const cases = [
  { kind: "image", prompt: "a horse", model: "flux3", width: 1536, height: 1024 },
  { kind: "image", prompt: "a horse", model: "flux3", upsample: false },
  { kind: "image", prompt: "a horse", model: "moss", negativePrompt: "blur" },
  { kind: "image", prompt: "a horse", model: "flux2" },
  { kind: "image", prompt: "a horse", model: "flux" },
  { kind: "video", prompt: "a horse runs", videoEngine: "ltx", startImage: "kon.png", durationSec: 4 },
  { kind: "video", prompt: "a horse runs", videoEngine: "wan", startImage: "kon.png" },
] as const;

async function main(): Promise<void> {
  const out: Record<string, unknown>[] = [];
  for (const raw of cases) {
    const body = generateBodySchema.parse(raw);
    const { workflow, template, engine } = await buildWorkflow(body);
    const json = JSON.stringify(workflow);
    assert(!/\{\{[A-Z_]+\}\}/.test(json), `${template}: placeholder left`);
    assert(!LEGACY.test(json), `${template}: legacy model in graph`);
    out.push({ template, engine, nodes: Object.keys(workflow).length });
  }

  const flux3 = (await buildWorkflow(generateBodySchema.parse(cases[0]))).workflow;
  assert(flux3["32"].inputs.switch === true, "flux3: upsample on by default");
  assert(String(flux3["31"].inputs.prompt).startsWith("TARGET CANVAS: 3:2"), "flux3: aspect");
  assert(flux3["7"].inputs.steps === 16 && flux3["7"].inputs.cfg === 1, "flux3: defaults");
  const flux3Off = (await buildWorkflow(generateBodySchema.parse(cases[1]))).workflow;
  assert(flux3Off["32"].inputs.switch === false, "flux3: upsample off");
  const moss = (await buildWorkflow(generateBodySchema.parse(cases[2]))).workflow;
  assert(moss["7"].inputs.steps === 25 && moss["7"].inputs.cfg === 2.5, "moss: defaults");
  assert(String(moss["5"].inputs.text).endsWith("blur"), "moss: negative");
  const legacyFlux = await buildWorkflow(generateBodySchema.parse(cases[4]));
  assert(legacyFlux.engine === "flux2", "model=flux → Flux.2");

  const ltx = (await buildWorkflow(generateBodySchema.parse(cases[5]))).workflow;
  assert(ltx["398:362"].inputs.value === 4, "ltx: duration");
  assert(ltx["398:372"].inputs.value === 1152 && ltx["398:360"].inputs.value === 768, "ltx: size");
  assert(ltx["75"].inputs.filename_prefix === "studio/video-ltx-c0", "ltx: prefix");
  assert(ltx["395"].inputs.image === "kon.png", "ltx: image");

  const plan10 = planVideo({ videoEngine: "ltx", durationSec: 10 });
  assert(plan10.frames === 241 && plan10.chunkPlan?.chunkCount === 1, "ltx: 10 s = 241 klatek, 1 przejście");
  const plan30 = planVideo({ videoEngine: "ltx", durationSec: 30 });
  assert(plan30.durationSec === 10 && plan30.durationClamped, "ltx: limit 10 s");
  const wan12 = planVideo({ videoEngine: "wan", durationSec: 12 });
  assert(wan12.chunkPlan?.chunked === true, "wan: 12 s → odcinki");

  console.log(JSON.stringify({ ok: true, workflows: out }, null, 1));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
