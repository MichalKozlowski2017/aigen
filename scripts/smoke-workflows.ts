/**
 * Smoke: buduje workflow każdego silnika Comfy (FLUX 3, MOSS, Flux.2, LTX-2.5, Wan 2.2)
 * i sprawdza, że nie zostały placeholdery {{…}} ani stare modele.
 *
 *   npx --yes tsx scripts/smoke-workflows.ts
 */
import { PROMPT_MAX } from "../src/lib/studio/defaults";
import { generateBodySchema } from "../src/lib/studio/schemas";
import { IMAGE_FORMAT_PRESETS } from "../src/lib/studio/image-presets";
import { preparePromptForModel } from "../src/lib/studio/prompt-boost";
import { buildRecipe, recipeFromBytes } from "../src/lib/studio/recipe";
import { splitPromptStyles, togglePromptStyle } from "../src/lib/studio/prompt-styles";
import {
  countCuts,
  fillCharacters,
  parseCharacters,
  planMusic,
  shotPrompt,
  splitScript,
  unknownCharacters,
} from "../src/lib/studio/shot-film";
import { parseScenario } from "../src/lib/studio/scenario";
import { dropCleared, parseGalleryCleared } from "../src/lib/studio/gallery-index";
import { ltxEstimateMinutes, ltxSceneTimes, planLtxScenes } from "../src/lib/studio/ltx-scenes";
import {
  LTX_PREVIOUS_CLIP,
  buildLtxSceneWorkflows,
  buildMusicWorkflow,
  buildWorkflow,
  planVideo,
} from "../src/lib/studio/workflow-builder";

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

  // Długi opis dochodzi do modelu w całości, a ponad limit jest odrzucany.
  const long = `${"a horse runs through the meadow. ".repeat(600)}THE END`;
  for (const raw of cases) {
    const { workflow } = await buildWorkflow(generateBodySchema.parse({ ...raw, prompt: long }));
    assert(JSON.stringify(workflow).includes(long), `${raw.kind}: long prompt cut`);
  }
  assert(!generateBodySchema.safeParse({ ...cases[0], prompt: "a".repeat(PROMPT_MAX + 1) }).success, "prompt limit");

  // LTX: rozwinięty opis bez powtórki, długi scenariusz dosłownie.
  const expanded = (await buildWorkflow(generateBodySchema.parse(cases[5]))).workflow;
  assert(expanded["398:383"].inputs.value === true, "ltx: krótki opis rozwijany");
  assert(String(expanded["398:382"].inputs.on_true) === "398:398,0", "ltx: rozwinięcie przechodzi przez ucinanie powtórki");
  const cut = expanded["398:398"].inputs;
  const dedupe = (t: string) =>
    t.replace(new RegExp(String(cut.regex_pattern), "s"), String(cut.replace).replace("\\1", "$1"));
  const scene = "A medium shot frames two cats standing at a stove. The pan slides away and the cheese lands on the steel.";
  assert(dedupe(`${scene}${scene.slice(0, 70)}`) === scene, "ltx: powtórka ucięta");
  assert(dedupe(`${scene}\n\n${scene}`) === scene, "ltx: powtórka po odstępie ucięta");
  assert(dedupe(scene) === scene, "ltx: opis bez powtórki nietknięty");
  const script = (await buildWorkflow(generateBodySchema.parse({ ...cases[5], prompt: "0–3s: the cat stirs. ".repeat(40) }))).workflow;
  assert(script["398:383"].inputs.value === false, "ltx: scenariusz idzie dosłownie");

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

  for (const preset of IMAGE_FORMAT_PRESETS) {
    for (const size of Object.values(preset.sizes)) {
      const body = generateBodySchema.parse({ kind: "image", prompt: "a horse", ...size });
      const { workflow } = await buildWorkflow(body);
      assert(
        workflow["6"].inputs.width === size.width && workflow["6"].inputs.height === size.height,
        `flux3: preset ${preset.id} ${size.width}×${size.height}`
      );
    }
  }

  const styled = await preparePromptForModel({ prompt: "a horse.", engine: "flux3", styles: ["natural-skin", "photoreal"] });
  assert(/^Photographic style: unretouched .*; skin .*\. Scene: a horse\.$/.test(styled.modelPrompt), "styles: apply");
  const split = splitPromptStyles(styled.modelPrompt);
  assert(split.prompt === "a horse." && split.styles.join() === "photoreal,natural-skin", "styles: rozdzielenie");
  const phone = await preparePromptForModel({
    prompt: "A cinematic portrait of a couple; photo taken with a Sony A7IV 85mm f/1.8 camera; shallow depth of field, hyper-detailed.",
    engine: "flux3",
    styles: ["photoreal", "phone"],
  });
  assert(phone.modelPrompt.endsWith("Scene: A portrait of a couple."), `styles: strip → ${phone.modelPrompt}`);
  const pl = await preparePromptForModel({
    prompt: 'filmowy portret żeglarza, płytka głębia ostrości, obiektyw 85mm, szyld "Świeży chleb"',
    engine: "flux3",
    styles: ["phone"],
  });
  assert(!pl.translated && pl.warnings.length === 0, "flux3: polski bez tłumacza");
  assert(pl.modelPrompt.endsWith('Scene: portret żeglarza, szyld "Świeży chleb"'), `styles: PL → ${pl.modelPrompt}`);
  const crew = await preparePromptForModel({ prompt: "ekipa filmowa w sali kinowej, zdjęcie w filmowym stylu", engine: "flux3", styles: ["photoreal"] });
  assert(crew.modelPrompt.endsWith("Scene: ekipa filmowa w sali kinowej, zdjęcie"), `styles: PL treść → ${crew.modelPrompt}`);
  const cine = await preparePromptForModel({ prompt: "cinematic horse", engine: "flux3", styles: ["photoreal", "cinematic"] });
  assert(cine.modelPrompt.endsWith("Scene: cinematic horse"), "styles: filmowy klimat zostawia cinematic");
  const plain = await preparePromptForModel({ prompt: "a horse", engine: "flux3" });
  assert(plain.modelPrompt === "a horse", "styles: none → prompt bez zmian");
  const mossStyled = await preparePromptForModel({ prompt: "a horse", engine: "moss", styles: ["photoreal"] });
  assert(!/cinematic/.test(mossStyled.modelPrompt), "styles: zastępują dopisek jakości");
  const video = await preparePromptForModel({ prompt: "a horse", kind: "video", engine: "ltx", styles: ["photoreal"] });
  assert(video.modelPrompt === "a horse", "styles: nie dotyczą wideo");
  assert(togglePromptStyle(["photoreal", "cinematic"], "phone").join() === "photoreal,phone", "styles: wykluczanie");

  // Formularz wideo nie ma modelu obrazu: pusty nie może blokować zadania.
  for (const videoEngine of ["ltx", "wan"]) {
    const parsed = generateBodySchema.safeParse({ kind: "video", prompt: "a horse", model: "", videoEngine, startImage: "kon.png" });
    assert(parsed.success && parsed.data.model === undefined, `${videoEngine}: pusty model`);
  }

  const recipe = buildRecipe(
    { kind: "image", prompt: 'kot {na} "dachu" \\ i pies', seed: 5, width: 1024, height: 1024, styles: ["photoreal"] },
    "flux3"
  );
  const ascii = JSON.stringify(recipe).replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  const back = recipeFromBytes(`\x89PNG prompt\0{"1": {"inputs": {}}}....aigen\0${ascii}IDAT`);
  assert(back?.prompt === recipe.prompt && back.seed === 5 && back.styles[0] === "photoreal", "recipe: odczyt z metadanych");
  const old = recipeFromBytes(`xx${JSON.stringify(flux3).replace(/":/g, '": ')}yy`);
  assert(old?.prompt === "a horse" && old.width === 1536 && old.partial, "recipe: odczyt ze starego pliku");

  const ltx = (await buildWorkflow(generateBodySchema.parse(cases[5]))).workflow;
  assert(ltx["398:362"].inputs.value === 4, "ltx: duration");
  assert(ltx["398:372"].inputs.value === 1152 && ltx["398:360"].inputs.value === 768, "ltx: size");
  assert(ltx["75"].inputs.filename_prefix === "studio/video-ltx-c0", "ltx: prefix");
  assert(ltx["395"].inputs.image === "kon.png", "ltx: image");

  const t2v = await buildWorkflow(
    generateBodySchema.parse({ kind: "video", prompt: "a horse runs", videoEngine: "ltx", orientation: "portrait" })
  );
  assert(t2v.template === "txt2video-ltx25", "ltx t2v: template");
  assert(!/LoadImage|LTXVImgToVideoInplace|LTXVPreprocess/.test(JSON.stringify(t2v.workflow)), "ltx t2v: bez węzłów obrazu");
  assert(t2v.workflow["398:372"].inputs.value === 768, "ltx t2v: pion");
  for (const [id, node] of Object.entries(t2v.workflow)) {
    for (const [key, value] of Object.entries(node.inputs)) {
      if (Array.isArray(value)) assert(String(value[0]) in t2v.workflow, `ltx t2v: ${id}.${key} wskazuje na usunięty węzeł`);
    }
  }

  const plan10 = planVideo({ videoEngine: "ltx", durationSec: 10 });
  assert(plan10.frames === 241 && plan10.chunkPlan?.chunkCount === 1, "ltx: 10 s = 241 klatek, 1 przejście");
  const plan30 = planVideo({ videoEngine: "ltx", durationSec: 30 });
  assert(plan30.frames === 721 && !plan30.durationClamped && plan30.chunkPlan?.chunkCount === 1, "ltx: 30 s = 721 klatek, 1 przejście");
  assert(planVideo({ videoEngine: "ltx", durationSec: 75 }).durationSec === 60, "ltx: limit 60 s");
  for (let s = 31; s <= 60; s += 1) {
    const plan = planLtxScenes(s);
    assert(plan.chunks.reduce((n, c) => n + c.uniqueFrames, 0) === 24 * s + 1, `sceny ${s} s: suma klatek`);
    assert(plan.chunkCount === (s <= 40 ? 2 : 3), `sceny ${s} s: liczba`);
    assert(plan.chunks.every((c) => (c.length - 1) % 24 === 0 && c.length <= 21 * 24 + 1), `sceny ${s} s: długości`);
    assert(ltxSceneTimes(plan).at(-1)?.to === s, `sceny ${s} s: czasy`);
  }
  const film = generateBodySchema.parse({ kind: "video", prompt: "a", videoEngine: "ltx", durationSec: 50, seed: 7 });
  const scenes = buildLtxSceneWorkflows(film, ["one", "two", "three"]);
  scenes.forEach((graph, i) => {
    const text = JSON.stringify(graph);
    assert(text.includes(LTX_PREVIOUS_CLIP) === i > 0, `scena ${i}: poprzedni odcinek`);
    assert(!text.includes("poprzednia-scena.png") && !("395" in graph), `scena ${i}: bez obrazu`);
    assert(graph["398:376"].inputs.value === ["one", "two", "three"][i], `scena ${i}: opis`);
    assert(graph["398:339"].inputs.noise_seed === 7 + i, `scena ${i}: seed`);
    for (const [id, node] of Object.entries(graph)) {
      for (const [key, value] of Object.entries(node.inputs)) {
        if (Array.isArray(value)) assert(String(value[0]) in graph, `scena ${i}: ${id}.${key} wskazuje na usunięty węzeł`);
      }
    }
  });
  assert(scenes[1]!["prev:tail"].inputs.batch_index === 17 * 24 + 1 - 25, "scena 1: początek wspólnych klatek");
  assert(scenes[1]!["398:362"].inputs.value === 18, "scena 1: długość z zapasem");
  const eta = [1, 5, 10, 20, 30].map((s) => ltxEstimateMinutes(s, 1152, 768)).join();
  assert(eta === "0.5,1.5,2.5,4.5,8", `ltx: szacowany czas ${eta}`);
  const wan12 = planVideo({ videoEngine: "wan", durationSec: 12 });
  assert(wan12.chunkPlan?.chunked === true, "wan: 12 s → odcinki");

  // Film z ujęć: podział scenariusza, postacie, dźwięk i muzyka.
  const story =
    "A cinematic snowy forest at night. A wide shot shows a car. A hard cut transitions to three wolves. Cut to: a man says \"Go!\" He cuts to the left.";
  assert(countCuts(story) === 2, "ujęcia: liczba cięć");
  const parts = splitScript(story, 18);
  assert(parts?.look === "A cinematic snowy forest at night." && parts.shots.length === 3, "ujęcia: podział");
  assert(parts.shots[1]!.text === "Three wolves.", "ujęcia: opis bez słów o cięciu");
  assert(splitScript("One shot. Nothing more.", 6) === null, "ujęcia: bez cięć nie ma podziału");
  const people = parseCharacters("@Żona: a woman in red.\nman = a tall man");
  assert(
    fillCharacters("@żona meets @man. Then @żona waves.", people) === "A woman in red meets a tall man. Then żona waves.",
    "ujęcia: pełny opis postaci tylko raz"
  );
  assert(unknownCharacters("@man and @dog", people).join() === "dog", "ujęcia: nieopisana postać");
  assert(/voices and the natural sounds/.test(shotPrompt("A film.", 'He says "Hi."')), "ujęcia: głosy zostają");
  assert(!/only sounds/.test(shotPrompt("", "Soft piano music")), "ujęcia: opisana muzyka zostaje");

  // Długi film: scenariusz ze scenami i kilka utworów.
  const scenario = parseScenario(
    "**Wygląd filmu:** ciepły film 35 mm\n\n**Postacie:**\n- Jan: starzec z siwą brodą\n\n**Muzyka:** pianino\n\n" +
      "## Scena 1: Brzeg morza\nMiejsce: skały o świcie\n\n**Ujęcie 1 (6 s):** @Jan idzie plażą.\nKamera z boku.\n\n" +
      "**Ujęcie 2 (0:06–0:14):** Fale.\n\n## Scena 2: Latarnia\n- Ujęcie 3 – 5 s: Schody."
  );
  assert(scenario?.look === "ciepły film 35 mm" && scenario.music === "pianino", "scenariusz: wygląd i muzyka");
  assert(parseCharacters(scenario.characters).size === 1, "scenariusz: postacie");
  assert(scenario.scenes.map((s) => s.title).join("|") === "Brzeg morza|Latarnia", "scenariusz: nazwy scen");
  assert(scenario.scenes[0]!.look === "skały o świcie", "scenariusz: miejsce sceny");
  assert(
    scenario.scenes.flatMap((s) => s.shots.map((x) => x.durationSec)).join() === "6,8,5",
    "scenariusz: czasy ujęć"
  );
  assert(scenario.scenes[0]!.shots[0]!.text.includes("Kamera z boku"), "scenariusz: opis w kilku liniach");
  const huge = parseScenario(Array.from({ length: 130 }, (_, i) => `Ujęcie ${i + 1}: Coś numer ${i + 1}.`).join("\n"));
  assert(huge?.dropped === 10, "scenariusz: ujęcia ponad limit policzone");
  const parts10 = planMusic(Array.from({ length: 100 }, (_, i) => ({ durationSec: 6, scene: Math.floor(i / 9) })));
  assert(parts10.length === 4 && parts10[0]!.at === 0, "muzyka: 10 minut w czterech utworach");
  assert(parts10.at(-1)!.at + parts10.at(-1)!.seconds === 600, "muzyka: gra do końca filmu");
  assert(planMusic([{ durationSec: 60 }]).length === 1, "muzyka: krótki film ma jeden utwór");
  assert(shotPrompt("Look.", "Shot.", "Place.").startsWith("Look. Place. Shot."), "ujęcia: opis sceny w środku");

  const music = JSON.stringify(buildMusicWorkflow({ prompt: "warm \"strings\"", bpm: 70, seconds: 33, seed: 5 }));
  assert(!/\{\{[A-Z_]+\}\}/.test(music) && music.includes('warm \\"strings\\", instrumental'), "muzyka: szablon");

  // Wyczyszczona galeria: stare pozycje nie wracają, nawet dopisane ponownie z nową datą.
  const shelf = ["old.png", "again.mp4", "new.mp4"].map((filename, i) => ({
    filename,
    subfolder: "studio",
    type: "output",
    mtimeMs: [50, 200, 200][i],
  }));
  const wiped = parseGalleryCleared('{"clearedAt":100,"hidden":["output/studio/again.mp4"]}');
  assert(dropCleared(shelf, wiped).map((e) => e.filename).join() === "new.mp4", "galeria: tylko nowe");
  assert(dropCleared(shelf, parseGalleryCleared(null)).length === 3, "galeria: bez czyszczenia wszystko");
  assert(parseGalleryCleared("{") === null, "galeria: zepsuty plik nie czyści");

  console.log(JSON.stringify({ ok: true, workflows: out }, null, 1));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
