import type { GenerateBody } from "./schemas";
import {
  DEFAULT_LTX_NEGATIVE,
  DEFAULT_MOSS_NEGATIVE,
  DEFAULT_WAN_NEGATIVE,
} from "./defaults";
import {
  DEFAULT_FLUX_CLIP_TYPE,
  aspectLabel,
  getFluxClipName,
  getFluxUnetName,
  getFluxVaeName,
  getFluxWeightDtype,
  getImageEngine,
  resolveImageEngine,
  type ImageEngine,
} from "./image-engines";
import {
  DEFAULT_VIDEO_ENGINE,
  DEFAULT_WAN_CLIP,
  DEFAULT_WAN_VAE,
  LTX_UI_LIMITS,
  WAN_UI_LIMITS,
  clampLtxDuration,
  isVideoEngine,
  ltxFramesForDuration,
  maxWanDurationAtFps,
  preferredWanChunkLength,
  snapLtxSize,
  snapWanFps,
  snapWanLength,
  type VideoEngineId,
} from "./video-engines";
import {
  WAN22_FAST_CFG,
  WAN22_FAST_HIGH_END_STEP,
  WAN22_FAST_LORA_STRENGTH,
  WAN22_FAST_LOW_END_STEP,
  WAN22_FAST_SAMPLER,
  WAN22_FAST_SCHEDULER,
  WAN22_FAST_SHIFT,
  WAN22_FAST_STEPS,
  WAN22_I2V_HIGH_NOISE_FP8,
  WAN22_I2V_LOW_NOISE_FP8,
  WAN22_LIGHTX2V_LORA_HIGH,
  WAN22_LIGHTX2V_LORA_LOW,
} from "./wan22";
import {
  WAN_CHUNK_OVERLAP,
  planWanChunks,
  type ChunkPlan,
} from "./wan-chunks";
import { isLtxScript } from "./ltx-prompt";
import { LTX_SCENE_OVERLAP, ltxChunkSeconds, planLtxScenes } from "./ltx-scenes";
import { applyVideoOrientationSize } from "./video-orientation";
import img2videoLtx25Template from "./workflows/img2video-ltx25.json";
import musicAce15Template from "./workflows/music-ace15.json";
import txt2imgFlux2Template from "./workflows/txt2img-flux2.json";
import txt2imgFlux3Template from "./workflows/txt2img-flux3.json";
import txt2imgMossTemplate from "./workflows/txt2img-moss.json";
import txt2videoWanTemplate from "./workflows/txt2video-wan.json";

export type { ChunkPlan } from "./wan-chunks";
export { planWanChunks } from "./wan-chunks";
export { ltxEstimateMinutes, ltxSceneTimes } from "./ltx-scenes";
export { DEFAULT_LTX_NEGATIVE, DEFAULT_MOSS_NEGATIVE, DEFAULT_WAN_NEGATIVE } from "./defaults";
export {
  DEFAULT_VIDEO_ENGINE,
  DEFAULT_WAN_CLIP,
  DEFAULT_WAN_VAE,
  LTX25_MODEL_FILES,
  WAN_UI_LIMITS,
  WAN_FPS_OPTIONS,
  WAN_CHUNK_SMOKE,
  WAN_CHUNK_MID,
  WAN_CHUNK_QUALITY_720,
  WAN_CHUNK_PREFERRED_FAST,
  WAN_CHUNK_LENGTH_OPTIONS,
  LTX_UI_LIMITS,
  clampLtxDuration,
  ltxFramesForDuration,
  snapLtxSize,
  VIDEO_ENGINE_OPTIONS,
  snapWanLength,
  snapWanFps,
  maxWanDurationAtFps,
  effectiveDurationSec,
  isChunkedVideoEngine,
  preferredWanChunkLength,
  type VideoEngineId,
  type WanChunkLengthOption,
} from "./video-engines";
export {
  VIDEO_ORIENTATION_LAST_KEY,
  VIDEO_ORIENTATION_OPTIONS,
  VIDEO_ORIENTATION_STORAGE_KEY,
  applyVideoOrientationSize,
  parseVideoOrientationMode,
  parseVideoOrientationResolved,
  resolveVideoOrientation,
  videoSizeForOrientation,
  type VideoOrientationMode,
  type VideoOrientationResolved,
} from "./video-orientation";

type WorkflowNode = {
  class_type: string;
  inputs: Record<string, unknown>;
};

type WorkflowGraph = Record<string, WorkflowNode>;

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function asGraph(raw: unknown): WorkflowGraph {
  const clone = deepClone(raw) as Record<string, unknown>;
  delete clone._meta;
  return clone as WorkflowGraph;
}

type TemplateValue = string | number | boolean;

/**
 * Wstawia wartości w miejsca {{KLUCZ}} (jak `comfy.ts fill()` w skillu comfyui):
 * pole równe dokładnie „{{KLUCZ}}” dostaje wartość z typem (liczba, bool),
 * a w dłuższym tekście placeholder jest zamieniany na tekst.
 */
export function fillTemplate(
  raw: unknown,
  values: Record<string, TemplateValue>
): WorkflowGraph {
  const visit = (node: unknown): unknown => {
    if (typeof node === "string") {
      const exact = /^\{\{([A-Z_]+)\}\}$/.exec(node);
      if (exact && exact[1]! in values) return values[exact[1]!];
      return node.replace(/\{\{([A-Z_]+)\}\}/g, (match, key: string) =>
        key in values ? String(values[key]) : match
      );
    }
    if (Array.isArray(node)) return node.map(visit);
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node)) out[k] = visit(v);
      return out;
    }
    return node;
  };
  const graph = asGraph(visit(raw));
  const left = JSON.stringify(graph).match(/\{\{[A-Z_]+\}\}/g);
  if (left) {
    throw new Error(`Workflow ma niewypełnione pola: ${[...new Set(left)].join(", ")}`);
  }
  return graph;
}

function imageBasename(raw: string | undefined): string {
  const v = raw?.trim() || "start.png";
  return v.includes("/") ? v.slice(v.lastIndexOf("/") + 1) : v;
}

export function resolveSeed(seed: number | undefined): number {
  return seed === undefined || seed < 0
    ? Math.floor(Math.random() * 2_147_483_647)
    : seed;
}

export type WorkflowEngine = ImageEngine | "ltx" | "wan";

export type BuildWorkflowResult = {
  workflow: WorkflowGraph;
  template: string;
  engine: WorkflowEngine;
  /** Ostrzeżenia dla UI / pipeline. */
  warnings?: string[];
};

/** Buduje workflow ComfyUI API z pól formularza. */
export async function buildWorkflow(
  body: GenerateBody
): Promise<BuildWorkflowResult> {
  if (body.kind === "video") {
    const engine = resolveVideoEngine(body);
    if (engine === "wan") {
      return {
        workflow: buildWanVideoWorkflow(body),
        template: "txt2video-wan",
        engine: "wan",
      };
    }
    return {
      workflow: buildLtxVideoWorkflow(body),
      template: body.startImage?.trim() ? "img2video-ltx25" : "txt2video-ltx25",
      engine: "ltx",
    };
  }
  const engine = resolveImageEngine(body.model);
  if (engine === "flux2") {
    return {
      workflow: buildFlux2ImageWorkflow(body),
      template: "txt2img-flux2",
      engine,
    };
  }
  if (engine === "moss") {
    return {
      workflow: buildMossImageWorkflow(body),
      template: "txt2img-moss",
      engine,
    };
  }
  return {
    workflow: buildFlux3ImageWorkflow(body),
    template: "txt2img-flux3",
    engine,
  };
}

export function resolveVideoEngine(body: {
  videoEngine?: string;
  model?: string;
}): VideoEngineId {
  if (isVideoEngine(body.videoEngine)) {
    return body.videoEngine;
  }
  const m = body.model?.toLowerCase() ?? "";
  if (m.includes("wan")) return "wan";
  if (m.includes("ltx")) return "ltx";
  return DEFAULT_VIDEO_ENGINE;
}

function imageSize(body: GenerateBody): { width: number; height: number } {
  // EmptyFlux2LatentImage: wielokrotność 16
  const snap = (v: number | undefined) =>
    Math.max(256, Math.round((v ?? 1024) / 16) * 16);
  return { width: snap(body.width), height: snap(body.height) };
}

function setBatch(graph: WorkflowGraph, nodeId: string, batch: number | undefined) {
  if (graph[nodeId]) graph[nodeId].inputs.batch_size = Math.max(1, batch ?? 1);
}

/**
 * FLUX 3 Klein: Qwen3-VL 4B jako tekst, KSampler euler/simple, cfg 1.
 * Z włączonym upsample prompt rozpisuje Qwen 3.5 9B (węzły 30–33);
 * tekst po rozpisaniu wraca w wyjściu PreviewAny (33).
 */
function buildFlux3ImageWorkflow(body: GenerateBody): WorkflowGraph {
  const spec = getImageEngine("flux3");
  const { width, height } = imageSize(body);
  const graph = fillTemplate(txt2imgFlux3Template, {
    PROMPT: body.prompt,
    SEED: resolveSeed(body.seed),
    WIDTH: width,
    HEIGHT: height,
    STEPS: body.steps ?? spec.defaultSteps,
    GUIDANCE: body.cfg ?? spec.defaultCfg,
    PREFIX: "studio/txt2img-flux3",
    UPSAMPLE: body.upsample !== false,
    ASPECT: aspectLabel(width, height),
  });
  setBatch(graph, "6", body.batch);
  return graph;
}

/** MOSS-Image SFT: Qwen 3.5 9B jako tekst, er_sde/simple, cfg 2.5, z negatywem. */
function buildMossImageWorkflow(body: GenerateBody): WorkflowGraph {
  const spec = getImageEngine("moss");
  const { width, height } = imageSize(body);
  const graph = fillTemplate(txt2imgMossTemplate, {
    PROMPT: body.prompt,
    NEGATIVE: body.negativePrompt?.trim() || DEFAULT_MOSS_NEGATIVE,
    SEED: resolveSeed(body.seed),
    WIDTH: width,
    HEIGHT: height,
    STEPS: body.steps ?? spec.defaultSteps,
    GUIDANCE: body.cfg ?? spec.defaultCfg,
    PREFIX: "studio/txt2img-moss",
  });
  setBatch(graph, "6", body.batch);
  return graph;
}

/**
 * Flux.2 Dev (fp8): UNETLoader + CLIPLoader(type=flux2) + VAE + FluxGuidance
 * + Flux2Scheduler + EmptyFlux2LatentImage + SamplerCustomAdvanced.
 */
function buildFlux2ImageWorkflow(body: GenerateBody): WorkflowGraph {
  const spec = getImageEngine("flux2");
  const graph = asGraph(txt2imgFlux2Template);
  const { width, height } = imageSize(body);

  graph["122"].inputs.unet_name = getFluxUnetName();
  graph["122"].inputs.weight_dtype = getFluxWeightDtype();
  graph["111"].inputs.clip_name = getFluxClipName();
  graph["111"].inputs.type = DEFAULT_FLUX_CLIP_TYPE;
  graph["111"].inputs.device = "default";
  graph["108"].inputs.vae_name = getFluxVaeName();
  graph["115"].inputs.text = body.prompt;
  graph["106"].inputs.guidance = body.cfg ?? spec.defaultCfg;
  graph["113"].inputs.width = width;
  graph["113"].inputs.height = height;
  graph["113"].inputs.batch_size = body.batch ?? 1;
  graph["112"].inputs.steps = body.steps ?? spec.defaultSteps;
  graph["112"].inputs.width = width;
  graph["112"].inputs.height = height;
  graph["114"].inputs.noise_seed = resolveSeed(body.seed);

  return graph;
}

export function estimateVideoFrames(durationSec: number, fps: number): number {
  return Math.max(1, Math.round(durationSec * fps));
}

export type VideoPlan = {
  engine: VideoEngineId;
  width: number;
  height: number;
  fps: number;
  /** Czas zadany przez usera (po clamp UI maxDurationSec). */
  durationSec: number;
  /** Faktyczna długość po sklejeniu = uniqueFrames/fps */
  effectiveDurationSec: number;
  /** Unikalne klatki w finalnym mp4 (po overlap) */
  frames: number;
  /** true gdy UI musiał przyciąć czas do maxDurationSec */
  durationClamped: boolean;
  /** Max s jednego odcinka przy FPS */
  maxDurationAtFps: number;
  vramRisky: boolean;
  /** Plan odcinków (LTX-2.5 = zawsze 1, Wan = 81 klatek na odcinek) */
  chunkPlan?: ChunkPlan;
  /** true gdy wynik ma ścieżkę dźwiękową (LTX-2.5) */
  hasAudio?: boolean;
};

export function planVideo(body: {
  videoEngine?: string;
  model?: string;
  width?: number;
  height?: number;
  fps?: number;
  durationSec?: number;
  maxPerChunk?: number;
}): VideoPlan {
  const engine = resolveVideoEngine(body);
  if (engine === "wan") return planWanVideo(body);
  return planLtxVideo(body);
}

export function planWanVideo(body: {
  width?: number;
  height?: number;
  fps?: number;
  durationSec?: number;
  /** UI / API override max klatek/odcinek (4n+1). Domyślnie 81 (480p) / 65 (720p). */
  maxPerChunk?: number;
}): VideoPlan {
  const width =
    Math.round(
      Math.min(body.width ?? WAN_UI_LIMITS.defaultWidth, WAN_UI_LIMITS.maxWidth) /
        16
    ) * 16;
  const height =
    Math.round(
      Math.min(
        body.height ?? WAN_UI_LIMITS.defaultHeight,
        WAN_UI_LIMITS.maxHeight
      ) / 16
    ) * 16;
  const fps = snapWanFps(
    Math.min(
      Math.max(Math.round(body.fps ?? WAN_UI_LIMITS.defaultFps), 1),
      WAN_UI_LIMITS.maxFps
    )
  );
  const requested = Math.max(
    body.durationSec ?? WAN_UI_LIMITS.defaultDurationSec,
    1
  );
  const durationSec = Math.min(requested, WAN_UI_LIMITS.maxDurationSec);
  const requestedFrames = estimateVideoFrames(durationSec, fps);
  const maxPerChunk = preferredWanChunkLength({
    width,
    height,
    override: body.maxPerChunk,
  });
  const chunkPlan = planWanChunks(requestedFrames, fps, { maxPerChunk });
  const is720 = Math.min(width, height) >= 640 || Math.max(width, height) >= 1024;
  const comfort = is720
    ? WAN_UI_LIMITS.comfortLength720
    : WAN_UI_LIMITS.comfortLength;

  return {
    engine: "wan",
    width: Math.max(64, width),
    height: Math.max(64, height),
    fps,
    durationSec,
    effectiveDurationSec: chunkPlan.effectiveDurationSec,
    frames: chunkPlan.totalUniqueFrames,
    durationClamped: requested > WAN_UI_LIMITS.maxDurationSec + 0.05,
    maxDurationAtFps: maxWanDurationAtFps(fps),
    vramRisky: chunkPlan.chunks.some((c) => c.length > comfort) || is720,
    chunkPlan,
    hasAudio: false,
  };
}

/**
 * LTX-2.5: 24 fps, pełne sekundy 1–60 (klatki = 24·s + 1), wymiary co 64 px.
 * Do 30 s jedno przejście, dłużej sceny (planLtxScenes).
 */
export function planLtxVideo(body: {
  width?: number;
  height?: number;
  durationSec?: number;
}): VideoPlan {
  const width = snapLtxSize(body.width ?? LTX_UI_LIMITS.defaultWidth, LTX_UI_LIMITS.maxWidth);
  const height = snapLtxSize(
    body.height ?? LTX_UI_LIMITS.defaultHeight,
    LTX_UI_LIMITS.maxHeight
  );
  const fps = LTX_UI_LIMITS.defaultFps;
  const requested = body.durationSec ?? LTX_UI_LIMITS.defaultDurationSec;
  const durationSec = clampLtxDuration(requested);
  const frames = ltxFramesForDuration(durationSec);
  const chunkPlan = planLtxScenes(durationSec);
  return {
    engine: "ltx",
    width,
    height,
    fps,
    durationSec,
    effectiveDurationSec: Math.round((frames / fps) * 100) / 100,
    frames,
    durationClamped: requested > LTX_UI_LIMITS.maxDurationSec + 0.05,
    maxDurationAtFps: LTX_UI_LIMITS.maxDurationSec,
    vramRisky:
      chunkPlan.maxPerChunk > LTX_UI_LIMITS.comfortLength &&
      width * height > LTX_UI_LIMITS.comfortPixels,
    chunkPlan,
    hasAudio: true,
  };
}

/** Pion/Poziom wymusza parę wymiarów silnika; Auto zostawia width/height z formularza. */
function orientedSize(
  engine: "ltx" | "wan",
  body: GenerateBody
): { width?: number; height?: number } {
  if (!body.orientation || body.orientation === "auto") {
    return { width: body.width, height: body.height };
  }
  const size = applyVideoOrientationSize({
    engine,
    orientation: body.orientation,
    width: body.width,
    height: body.height,
  });
  return { width: size.width, height: size.height };
}

/**
 * LTX-2.5 z dźwiękiem (oficjalny szablon video_ltx2_5_i2v), z obrazu startowego
 * albo z samego opisu, gdy obrazu nie ma:
 * dwa etapy próbkowania (połowa rozdzielczości → upscaler latentu ×2),
 * Gemma 4 12B jako tekst, opcjonalnie rozpisanie promptu przez Gemma 4 E2B.
 * Wyjście: SaveVideo (mp4 z audio) jako studio/video-ltx-c0.
 */
function buildLtxVideoWorkflow(
  body: GenerateBody,
  sceneSec?: number,
  prefix = "studio/video-ltx-c0"
): WorkflowGraph {
  const plan = planLtxVideo({
    ...orientedSize("ltx", body),
    durationSec: body.durationSec,
  });
  const startImage = body.startImage?.trim();
  const graph = fillTemplate(img2videoLtx25Template, {
    PROMPT:
      body.prompt?.trim() ||
      "cinematic motion, natural movement, detailed, realistic lighting",
    NEGATIVE: body.negativePrompt?.trim() || DEFAULT_LTX_NEGATIVE,
    SEED: resolveSeed(body.seed),
    WIDTH: plan.width,
    HEIGHT: plan.height,
    DURATION: Math.min(sceneSec ?? plan.durationSec, LTX_UI_LIMITS.singlePassSec),
    IMAGE: startImage ? imageBasename(startImage) : "",
    PREFIX: prefix,
    UPSAMPLE: body.upsample !== false && !isLtxScript(body.prompt),
  });
  if (!startImage) removeLtxStartImage(graph);
  return graph;
}

/** W to miejsce worker na Legionie wpisuje plik poprzedniej sceny. */
export const LTX_PREVIOUS_CLIP = "{{PREVIOUS_CLIP}}";

/**
 * Długi film LTX-2.5: gotowe grafy wszystkich scen. Worker na Legionie zleca je po kolei
 * i skleja wynik (scripts/legion/aigen-queue-worker.py), więc graf jest opisany tylko tutaj.
 */
export function buildLtxSceneWorkflows(body: GenerateBody, prompts: string[]): WorkflowGraph[] {
  const { chunks } = planLtxScenes(body.durationSec);
  if (prompts.length !== chunks.length) {
    throw new Error(`Film ma ${chunks.length} sceny, a opisów jest ${prompts.length}.`);
  }
  const seed = resolveSeed(body.seed);
  return chunks.map((chunk, i) => {
    const graph = buildLtxVideoWorkflow(
      {
        ...body,
        prompt: prompts[i]!,
        seed: (seed + i) % 2_147_483_647,
        // Zastępnik, żeby zostały węzły obrazu: podłącza je continueLtxScene.
        startImage: i === 0 ? body.startImage : "poprzednia-scena.png",
      },
      ltxChunkSeconds(chunk),
      `studio/ltx-scene-c${i}`
    );
    if (i > 0) continueLtxScene(graph, chunks[i - 1]!.length, chunk.length);
    return graph;
  });
}

/** Scena zaczyna się od ostatniej sekundy obrazu i dźwięku poprzedniej, zostawionej bez zmian. */
function continueLtxScene(graph: WorkflowGraph, previousFrames: number, frames: number): void {
  const fps = LTX_UI_LIMITS.defaultFps;
  const from = previousFrames - LTX_SCENE_OVERLAP;
  const node = (class_type: string, inputs: Record<string, unknown>) => ({ class_type, inputs });
  const keepAudio = (audio_latent: unknown, max_length: "pad" | "partial") =>
    node("LTXVAudioVideoMask", {
      video_fps: fps,
      video_start_time: 0,
      video_end_time: frames / fps,
      audio_start_time: LTX_SCENE_OVERLAP / fps,
      audio_end_time: frames / fps,
      max_length,
      existing_mask_mode: "overwrite",
      audio_latent,
    });

  for (const id of ["395", "398:351", "398:350"]) delete graph[id];
  graph["prev:file"] = node("LoadVideo", { file: LTX_PREVIOUS_CLIP });
  graph["prev:parts"] = node("GetVideoComponents", { video: ["prev:file", 0] });
  graph["prev:tail"] = node("ImageFromBatch", {
    image: ["prev:parts", 0],
    batch_index: from,
    length: LTX_SCENE_OVERLAP,
  });
  graph["prev:last"] = node("ImageFromBatch", {
    image: ["prev:parts", 0],
    batch_index: previousFrames - 1,
    length: 1,
  });
  // Model rozwijający opis widzi, na czym skończyła się poprzednia scena.
  graph["398:380"].inputs.image = ["prev:last", 0];
  for (const id of ["398:357", "398:349"]) {
    Object.assign(graph[id].inputs, { image: ["prev:tail", 0], strength: 1 });
  }
  graph["prev:sound"] = node("TrimAudioDuration", {
    audio: ["prev:parts", 1],
    start_index: from / fps,
    duration: LTX_SCENE_OVERLAP / fps,
  });
  graph["prev:latent"] = node("LTXVAudioVAEEncode", {
    audio: ["prev:sound", 0],
    audio_vae: ["398:386", 0],
  });
  graph["prev:mask1"] = keepAudio(["prev:latent", 0], "pad");
  graph["398:377"].inputs.audio_latent = ["prev:mask1", 1];
  graph["prev:mask2"] = keepAudio(["398:367", 1], "partial");
  graph["398:340"].inputs.audio_latent = ["prev:mask2", 1];
}

/** Muzyka pod film z ujęć: ACE-Step 1.5, bez wokalu. */
export function buildMusicWorkflow(music: { prompt: string; bpm: number; seconds: number; seed: number }): WorkflowGraph {
  return fillTemplate(musicAce15Template, {
    PROMPT: `${music.prompt}, instrumental, no vocals`,
    BPM: music.bpm,
    DURATION: music.seconds,
    SEED: music.seed,
  });
}

/** Tekst → wideo: te same wagi i etapy, ale latenty idą do próbkowania bez pierwszej klatki. */
function removeLtxStartImage(graph: WorkflowGraph): void {
  graph["398:377"].inputs.video_latent = ["398:356", 0];
  graph["398:340"].inputs.video_latent = ["398:348", 0];
  delete graph["398:380"].inputs.image;
  // LoadImage, skalowanie, LTXVPreprocess, oba LTXVImgToVideoInplace i ich „bypass”
  for (const id of ["395", "398:351", "398:350", "398:357", "398:349", "398:363"]) {
    delete graph[id];
  }
}

/**
 * Wan 2.2 I2V MoE: high noise (0→2) + low noise (2→4), lightx2v 4 kroki, CFG 1.
 * Odcinek > 0 pomija pierwszą klatkę (duplikat ostatniej z poprzedniego);
 * ltxSaveTail zapisuje ostatnią klatkę jako start następnego odcinka.
 */
function buildWanVideoWorkflow(body: GenerateBody): WorkflowGraph {
  const graph = asGraph(txt2videoWanTemplate);
  const seed = resolveSeed(body.seed);
  const plan = planWanVideo({ ...body, ...orientedSize("wan", body) });
  const chunkLength =
    body.ltxChunkLength != null
      ? snapWanLength(body.ltxChunkLength)
      : plan.chunkPlan && !plan.chunkPlan.chunked
        ? plan.chunkPlan.chunks[0]!.length
        : snapWanLength(plan.frames);
  const chunkIdx = body.ltxChunkIndex ?? 0;

  graph["37"].inputs.unet_name = WAN22_I2V_HIGH_NOISE_FP8;
  graph["57"].inputs.unet_name = WAN22_I2V_LOW_NOISE_FP8;
  graph["55"].inputs.lora_name = WAN22_LIGHTX2V_LORA_HIGH;
  graph["58"].inputs.lora_name = WAN22_LIGHTX2V_LORA_LOW;
  graph["55"].inputs.strength_model = WAN22_FAST_LORA_STRENGTH;
  graph["58"].inputs.strength_model = WAN22_FAST_LORA_STRENGTH;
  graph["54"].inputs.shift = WAN22_FAST_SHIFT;
  graph["60"].inputs.shift = WAN22_FAST_SHIFT;
  graph["38"].inputs.clip_name = DEFAULT_WAN_CLIP;
  graph["39"].inputs.vae_name = DEFAULT_WAN_VAE;
  graph["52"].inputs.image = imageBasename(body.startImage);
  graph["6"].inputs.text =
    body.prompt?.trim() ||
    "best quality, photorealistic motion, detailed, cinematic, static camera, medium shot";
  graph["7"].inputs.text = body.negativePrompt?.trim() || DEFAULT_WAN_NEGATIVE;
  graph["50"].inputs.width = plan.width;
  graph["50"].inputs.height = plan.height;
  graph["50"].inputs.length = chunkLength;

  const stages = [
    ["3", 0, WAN22_FAST_HIGH_END_STEP, "enable", "enable"],
    ["61", WAN22_FAST_HIGH_END_STEP, WAN22_FAST_LOW_END_STEP, "disable", "disable"],
  ] as const;
  for (const [id, start, end, addNoise, leftover] of stages) {
    Object.assign(graph[id].inputs, {
      noise_seed: seed,
      steps: WAN22_FAST_STEPS,
      cfg: WAN22_FAST_CFG,
      sampler_name: WAN22_FAST_SAMPLER,
      scheduler: WAN22_FAST_SCHEDULER,
      start_at_step: start,
      end_at_step: end,
      add_noise: addNoise,
      return_with_leftover_noise: leftover,
    });
  }

  graph["21"].inputs.frame_rate = plan.fps;
  graph["21"].inputs.filename_prefix = `studio/video-wan-c${chunkIdx}`;

  if (chunkIdx > 0) {
    spliceSkipOverlapFrames(graph, "21", chunkLength, WAN_CHUNK_OVERLAP);
  }

  if (body.ltxSaveTail) {
    graph["22"] = {
      class_type: "ImageFromBatch",
      inputs: {
        image: ["8", 0],
        batch_index: Math.max(0, chunkLength - 1),
        length: 1,
      },
    };
    graph["23"] = {
      class_type: "SaveImage",
      inputs: {
        images: ["22", 0],
        filename_prefix: `studio/wan-tail-c${chunkIdx}`,
      },
    };
  }

  return graph;
}

/**
 * Kolejny odcinek: pomiń pierwsze `overlap` klatek (duplikat ostatniej klatki
 * poprzedniego) przed VHS_VideoCombine — sklejanie idzie wtedy bez przycinania.
 * Comfy ImageFromBatch: length min=1, więc przy zbyt krótkim batchu nic nie wstawiamy.
 */
export function spliceSkipOverlapFrames(
  graph: WorkflowGraph,
  combineNodeId: string,
  batchLength: number,
  overlap: number = 1
): void {
  if (overlap <= 0) return;
  const combine = graph[combineNodeId];
  if (!combine?.inputs?.images) return;
  const keep = Math.floor(batchLength) - Math.floor(overlap);
  if (!Number.isFinite(keep) || keep < 1) {
    delete graph["24"];
    return;
  }
  const images = combine.inputs.images as [string, number];
  graph["24"] = {
    class_type: "ImageFromBatch",
    inputs: {
      image: images,
      batch_index: Math.floor(overlap),
      length: keep,
    },
  };
  combine.inputs.images = ["24", 0];
}

/** Długości ImageFromBatch w grafie (do testów smoke). */
export function imageFromBatchLengths(graph: WorkflowGraph): number[] {
  const out: number[] = [];
  for (const node of Object.values(graph)) {
    if (node?.class_type === "ImageFromBatch") {
      const len = node.inputs?.length;
      if (typeof len === "number") out.push(len);
    }
  }
  return out;
}
