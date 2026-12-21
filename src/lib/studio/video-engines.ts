/** Silniki wideo Studio: LTX-2.5 i Wan 2.2 na Legionie (RTX 5080, 16 GB VRAM) oraz MiniMax w chmurze. */

/**
 * Modele z enum `model` na POST /v2/video_generation
 * (OpenAPI platform.minimax.io, video generation v2).
 * Hailuo jest na POST /v1/video_generation — ten enum go nie przyjmuje.
 * Regeneracja (POST /v2/video_regeneration) nie jest modelem generacji.
 */
export type MinimaxModelId =
  | "MiniMax-H3"
  | "MiniMax-H3-Highspeed"
  | "MiniMax-H3-Lite"
  | "MiniMax-H3-Max";

export type MinimaxResolution = "480P" | "768P" | "2K";

/** Jedna opcja UI = model + rozdzielczość wyjścia. `h3-lite` zostaje Lite 768P. */
export type MinimaxVideoEngineId =
  | "h3-768p"
  | "h3-2k"
  | "h3-highspeed"
  | "h3-lite"
  | "h3-lite-480p"
  | "h3-max"
  | "h3-max-480p";

export type VideoEngineId = "ltx" | "wan" | MinimaxVideoEngineId;

/** LTX-2.5: obraz → wideo z dźwiękiem, 24 fps, jedno przejście. */
export const DEFAULT_VIDEO_ENGINE: VideoEngineId = "ltx";

/** LTX-2.5 (Lightricks, int8 convrot z Comfy-Org). Pliki zgodne z workflow img2video-ltx25.json. */
export const LTX25_MODEL_FILES = {
  transformer: "ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors",
  textEncoder: "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
  promptEnhancer: "gemma4_e2b_it_int8_convrot.safetensors",
  videoVae: "ltx-2.5-video-vae-bf16.safetensors",
  audioVae: "ltx-2.5-audio-vae-bf16.safetensors",
  latentUpscaler: "ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors",
} as const;

/** Wan 2.2 (MoE: high + low noise) — tekst i VAE. */
export const DEFAULT_WAN_CLIP = "umt5_xxl_fp8_e4m3fn_scaled.safetensors";
export const DEFAULT_WAN_VAE = "wan_2.1_vae.safetensors";

/** Dozwolone FPS Wan w UI (natywnie 16; 24 = gęstsze próbkowanie). Płynność 24 daje RIFE. */
export const WAN_FPS_OPTIONS = [16, 24] as const;
export type WanFpsOption = (typeof WAN_FPS_OPTIONS)[number];

const LOCAL_VIDEO_ENGINE_OPTIONS: Array<{
  id: VideoEngineId;
  label: string;
  blurb: string;
}> = [
  {
    id: "ltx",
    label: "LTX-2.5 (domyślny)",
    blurb:
      "Obraz → wideo z dźwiękiem, 24 fps, do 10 s w jednym przejściu. 5 s w 1152×768 to około minuty.",
  },
  {
    id: "wan",
    label: "Wan 2.2",
    blurb:
      "MoE (high + low noise) + lightx2v 4 kroki, bez dźwięku. Dłuższe wideo idzie odcinkami po 81 klatek; opcjonalnie RIFE i upscale.",
  },
];

/**
 * Długości odcinków Wan (4n+1). 81 klatek przy 16 fps to 5 s,
 * na RTX 5080 około 2 minut na odcinek przy 832×480.
 */
export const WAN_CHUNK_SMOKE = 33;
export const WAN_CHUNK_MID = 49;
export const WAN_CHUNK_QUALITY_720 = 65;
/** Domyślny odcinek Wan 2.2 — równy maxLength. */
export const WAN_CHUNK_PREFERRED_FAST = 81;
export const WAN_CHUNK_LENGTH_OPTIONS = [
  WAN_CHUNK_SMOKE,
  WAN_CHUNK_MID,
  WAN_CHUNK_QUALITY_720,
  WAN_CHUNK_PREFERRED_FAST,
] as const;
export type WanChunkLengthOption = (typeof WAN_CHUNK_LENGTH_OPTIONS)[number];

/** Wan 2.2 I2V — length 4n+1 (WanImageToVideo), dłuższe wideo: planWanChunks. */
export const WAN_UI_LIMITS = {
  maxWidth: 1280,
  maxHeight: 720,
  maxFps: 24,
  minLength: 17,
  /** Max klatek na jeden prompt Wan (4n+1). */
  maxLength: WAN_CHUNK_PREFERRED_FAST,
  comfortLength: WAN_CHUNK_PREFERRED_FAST,
  /** 720p: odcinek dłuższy niż 65 klatek ryzykuje brak VRAM. */
  comfortLength720: WAN_CHUNK_QUALITY_720,
  comfortDurationSec: 5,
  comfortFps: 16,
  defaultDurationSec: 5,
  defaultFps: 16,
  defaultWidth: 832,
  defaultHeight: 480,
  maxDurationSec: 60,
  note: "Wan 2.2: odcinki po 81 klatek (4n+1), dłuższe wideo sklejane. 720p wolniej; zwykle lepiej 480p + upscale ×2 + RIFE.",
} as const;

/** Preferowany maxPerChunk: 480p → 81, 720p → 65. */
export function preferredWanChunkLength(options: {
  width?: number;
  height?: number;
  override?: number;
}): number {
  if (
    typeof options.override === "number" &&
    Number.isFinite(options.override)
  ) {
    return snapWanLength(options.override);
  }
  const w = options.width ?? WAN_UI_LIMITS.defaultWidth;
  const h = options.height ?? WAN_UI_LIMITS.defaultHeight;
  const is720 = Math.min(w, h) >= 640 || Math.max(w, h) >= 1024;
  return is720 ? WAN_CHUNK_QUALITY_720 : WAN_CHUNK_PREFERRED_FAST;
}

export function snapWanFps(fps: number): WanFpsOption {
  const n = Math.round(fps);
  if (n >= 20) return 24;
  return 16;
}

/**
 * LTX-2.5: jedno przejście, 24 fps, czas w pełnych sekundach (klatki = 24·s + 1).
 * 10 s = 241 klatek — górna granica, którą Legion przechodzi bez dzielenia.
 * Wymiary wielokrotnością 64 (pierwszy etap liczy w połowie rozdzielczości).
 */
export const LTX_UI_LIMITS = {
  maxWidth: 1536,
  maxHeight: 1536,
  sizeStep: 64,
  maxFps: 24,
  minDurationSec: 1,
  maxDurationSec: 10,
  /** 24·10 + 1 */
  maxLength: 241,
  comfortLength: 121,
  comfortPixels: 1152 * 768,
  comfortDurationSec: 5,
  comfortFps: 24,
  defaultDurationSec: 5,
  defaultFps: 24,
  defaultWidth: 1152,
  defaultHeight: 768,
  note: "LTX-2.5: obraz → wideo z dźwiękiem, 24 fps, 1–10 s w jednym przejściu (bez sklejania). Wymiary co 64 px. 5 s w 1152×768 trwa około minuty.",
} as const;

/** Wymiar LTX-2.5: wielokrotność 64 w granicach UI. */
export function snapLtxSize(value: number, max: number = LTX_UI_LIMITS.maxWidth): number {
  const step = LTX_UI_LIMITS.sizeStep;
  const v = Math.round((Number.isFinite(value) ? value : step) / step) * step;
  return Math.min(max, Math.max(256, v));
}

/** Czas LTX-2.5: pełne sekundy 1–10. */
export function clampLtxDuration(value: number | undefined | null): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return LTX_UI_LIMITS.defaultDurationSec;
  }
  return Math.min(
    LTX_UI_LIMITS.maxDurationSec,
    Math.max(LTX_UI_LIMITS.minDurationSec, Math.round(value))
  );
}

/** Klatki LTX-2.5 dla czasu w sekundach (24·s + 1). */
export function ltxFramesForDuration(durationSec: number): number {
  return clampLtxDuration(durationSec) * LTX_UI_LIMITS.defaultFps + 1;
}

/**
 * MiniMax image-to-video na POST /v2/video_generation (pay-as-you-go).
 * Identyfikatory i pary rozdzielczości: OpenAPI v2 (26 Oct 2026).
 * USD/s: kolumna „Output Video per second” z platform.minimax.io/docs/pricing/overview
 * (ten sam dzień). Jeden obraz startowy mieści się w darmowym limicie zdjęć.
 * Klucz: MINIMAX_API_KEY — pay-as-you-go, nie subskrypcja i nie pakiet Hailuo.
 * Hailuo (POST /v1/video_generation) i regeneracja (/v2/video_regeneration) nie wchodzą.
 */
export const MINIMAX_API_KEY_ENV = "MINIMAX_API_KEY";

export type MinimaxEngineSpec = {
  id: MinimaxVideoEngineId;
  choiceLabel: string;
  model: MinimaxModelId;
  resolution: MinimaxResolution;
  usdPerSec: number;
  minDurationSec: number;
  maxDurationSec: number;
  defaultDurationSec: number;
  defaultFps: 24;
};

export const MINIMAX_VIDEO_ENGINES: readonly MinimaxEngineSpec[] = [
  {
    id: "h3-768p",
    choiceLabel: "H3 768P",
    model: "MiniMax-H3",
    resolution: "768P",
    usdPerSec: 0.08,
    minDurationSec: 4,
    maxDurationSec: 15,
    defaultDurationSec: 5,
    defaultFps: 24,
  },
  {
    id: "h3-2k",
    choiceLabel: "H3 2K",
    model: "MiniMax-H3",
    resolution: "2K",
    usdPerSec: 0.13,
    minDurationSec: 4,
    maxDurationSec: 15,
    defaultDurationSec: 5,
    defaultFps: 24,
  },
  {
    id: "h3-highspeed",
    choiceLabel: "H3-Highspeed 768P",
    model: "MiniMax-H3-Highspeed",
    resolution: "768P",
    usdPerSec: 0.06,
    minDurationSec: 4,
    maxDurationSec: 15,
    defaultDurationSec: 5,
    defaultFps: 24,
  },
  {
    id: "h3-lite",
    choiceLabel: "H3-Lite 768P",
    model: "MiniMax-H3-Lite",
    resolution: "768P",
    usdPerSec: 0.04,
    minDurationSec: 4,
    maxDurationSec: 15,
    defaultDurationSec: 5,
    defaultFps: 24,
  },
  {
    id: "h3-lite-480p",
    choiceLabel: "H3-Lite 480P",
    model: "MiniMax-H3-Lite",
    resolution: "480P",
    usdPerSec: 0.025,
    minDurationSec: 4,
    maxDurationSec: 15,
    defaultDurationSec: 5,
    defaultFps: 24,
  },
  {
    id: "h3-max",
    choiceLabel: "H3-Max 768P",
    model: "MiniMax-H3-Max",
    resolution: "768P",
    usdPerSec: 0.08,
    minDurationSec: 5,
    maxDurationSec: 15,
    defaultDurationSec: 5,
    defaultFps: 24,
  },
  {
    id: "h3-max-480p",
    choiceLabel: "H3-Max 480P",
    model: "MiniMax-H3-Max",
    resolution: "480P",
    usdPerSec: 0.05,
    minDurationSec: 5,
    maxDurationSec: 15,
    defaultDurationSec: 5,
    defaultFps: 24,
  },
];

const MINIMAX_BY_ID = new Map<MinimaxVideoEngineId, MinimaxEngineSpec>(
  MINIMAX_VIDEO_ENGINES.map((spec) => [spec.id, spec])
);

export const VIDEO_ENGINE_IDS = [
  "ltx",
  "wan",
  ...MINIMAX_VIDEO_ENGINES.map((spec) => spec.id),
] as const satisfies readonly VideoEngineId[];

/** Cena wyjścia przy przycisku: 0,04 albo 0,025. */
export function formatUsdPerSec(usdPerSec: number): string {
  const digits = usdPerSec < 0.03 ? 3 : 2;
  return usdPerSec.toFixed(digits).replace(".", ",");
}

export const VIDEO_ENGINE_OPTIONS: Array<{
  id: VideoEngineId;
  label: string;
  blurb: string;
}> = [
  ...LOCAL_VIDEO_ENGINE_OPTIONS,
  ...MINIMAX_VIDEO_ENGINES.map((spec) => ({
    id: spec.id,
    label: `${spec.choiceLabel} · ${formatUsdPerSec(spec.usdPerSec)} USD/s`,
    blurb: `${spec.model} · ${spec.minDurationSec}–${spec.maxDurationSec} s · pay-as-you-go · bez Comfy`,
  })),
];

export function isMinimaxVideoEngine(
  value: unknown
): value is MinimaxVideoEngineId {
  return typeof value === "string" && MINIMAX_BY_ID.has(value as MinimaxVideoEngineId);
}

export function getMinimaxEngine(id: MinimaxVideoEngineId): MinimaxEngineSpec {
  const spec = MINIMAX_BY_ID.get(id);
  if (!spec) {
    throw new Error(`Nieznany silnik MiniMax: ${id}`);
  }
  return spec;
}

function minimaxDisplaySide(resolution: MinimaxResolution): number {
  if (resolution === "2K") return 1440;
  if (resolution === "480P") return 480;
  return 768;
}

export function minimaxUiLimits(id: MinimaxVideoEngineId) {
  const spec = getMinimaxEngine(id);
  const side = minimaxDisplaySide(spec.resolution);
  return {
    minDurationSec: spec.minDurationSec,
    maxDurationSec: spec.maxDurationSec,
    defaultDurationSec: spec.defaultDurationSec,
    defaultFps: spec.defaultFps,
    maxFps: spec.defaultFps,
    defaultWidth: side,
    defaultHeight: side,
    maxWidth: side,
    maxHeight: side,
    note: `${spec.model} ${spec.resolution}, pay-as-you-go (~${formatUsdPerSec(spec.usdPerSec)} USD/s). Czas ${spec.minDurationSec}–${spec.maxDurationSec} s, domyślnie ${spec.defaultDurationSec} s. Obraz startowy to pierwsza klatka (kadr z obrazu). Comfy nie jest wymagane. Klucz MINIMAX_API_KEY (pay-as-you-go, nie pakiet Hailuo).`,
  };
}

/** Lite 768P — dotychczasowy silnik, jedna z opcji katalogu. */
export const MINIMAX_H3_LITE_MODEL = "MiniMax-H3-Lite" as const;
export const H3_LITE_RESOLUTION = "768P" as const;
export const H3_LITE_USD_PER_SEC = 0.04;

export const H3_LITE_UI_LIMITS = {
  ...minimaxUiLimits("h3-lite"),
  note: "MiniMax-H3-Lite 768P, pay-as-you-go (~0,04 USD/s). Czas 4–15 s, domyślnie 5 s (~0,20 USD). Obraz startowy to pierwsza klatka. Comfy nie jest wymagane. Klucz MINIMAX_API_KEY (pay-as-you-go, nie pakiet Hailuo).",
} as const;

/** Czas wybranego silnika MiniMax: liczba całkowita w zakresie tego modelu. */
export function clampMinimaxDuration(
  id: MinimaxVideoEngineId,
  value: number | undefined | null
): number {
  const spec = getMinimaxEngine(id);
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return spec.defaultDurationSec;
  }
  const rounded = Math.round(value);
  if (rounded < spec.minDurationSec) return spec.minDurationSec;
  if (rounded > spec.maxDurationSec) return spec.maxDurationSec;
  return rounded;
}

export function minimaxEstimatedUsd(
  id: MinimaxVideoEngineId,
  durationSec: number
): number {
  const spec = getMinimaxEngine(id);
  const seconds = clampMinimaxDuration(id, durationSec);
  return Math.round(seconds * spec.usdPerSec * 100) / 100;
}

/** Czas H3-Lite 768P: liczba całkowita w zakresie API. Brak wartości → 5 s. */
export function clampH3LiteDuration(value: number | undefined | null): number {
  return clampMinimaxDuration("h3-lite", value);
}

export function h3LiteEstimatedUsd(durationSec: number): number {
  return minimaxEstimatedUsd("h3-lite", durationSec);
}

/** Silnik chmurowy nie czeka na bramkę zdrowia ComfyUI. */
export function videoEngineSkipsComfyHealth(
  engine: string | undefined
): boolean {
  return isMinimaxVideoEngine(engine);
}

/** Zaokrąglij do 4n+1 (WanImageToVideo). */
export function snapWanLength(
  frames: number,
  maxPerChunk: number = WAN_UI_LIMITS.maxLength
): number {
  const clamped = Math.min(
    maxPerChunk,
    Math.max(WAN_UI_LIMITS.minLength, Math.round(frames))
  );
  const n = Math.round((clamped - 1) / 4);
  const snapped = n * 4 + 1;
  return Math.min(
    maxPerChunk,
    Math.max(WAN_UI_LIMITS.minLength, snapped)
  );
}

export function maxWanDurationAtFps(fps: number): number {
  const f = Math.min(
    Math.max(Math.round(fps) || WAN_UI_LIMITS.defaultFps, 1),
    WAN_UI_LIMITS.maxFps
  );
  return Math.floor((WAN_UI_LIMITS.maxLength / f) * 10) / 10;
}

export function effectiveDurationSec(frames: number, fps: number): number {
  const f = Math.max(1, fps);
  return Math.round((frames / f) * 100) / 100;
}

export function isVideoEngine(value: unknown): value is VideoEngineId {
  return value === "wan" || value === "ltx" || isMinimaxVideoEngine(value);
}

/** Silniki, które idą przez pipeline odcinków (tylko Wan; LTX-2.5 to jedno przejście). */
export function isChunkedVideoEngine(value: VideoEngineId): value is "wan" {
  return value === "wan";
}
