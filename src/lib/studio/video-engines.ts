/** Silniki wideo Studio: LTX-2.5 i Wan 2.2 na Legionie (RTX 5080, 16 GB VRAM). */

export type VideoEngineId = "ltx" | "wan";

/** LTX-2.5: opis (i opcjonalnie obraz) → wideo z dźwiękiem, 24 fps, jedno przejście. */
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

export const VIDEO_ENGINE_OPTIONS: Array<{
  id: VideoEngineId;
  label: string;
  blurb: string;
}> = [
  {
    id: "ltx",
    label: "LTX-2.5 (domyślny)",
    blurb:
      "Opis albo obraz → wideo z dźwiękiem, 24 fps, do 30 s w jednym przejściu. 5 s w 1152×768 to około minuty.",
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
 * 30 s = 721 klatek: zmierzone na Legionie 2026-12-23 w 1152×768 (8 min, 15 GB VRAM, obraz spójny do końca).
 * Wymiary wielokrotnością 64 (pierwszy etap liczy w połowie rozdzielczości).
 */
export const LTX_UI_LIMITS = {
  maxWidth: 1536,
  maxHeight: 1536,
  sizeStep: 64,
  maxFps: 24,
  minDurationSec: 1,
  maxDurationSec: 30,
  /** 24·30 + 1 */
  maxLength: 721,
  comfortLength: 121,
  comfortPixels: 1152 * 768,
  comfortDurationSec: 5,
  comfortFps: 24,
  defaultDurationSec: 5,
  defaultFps: 24,
  defaultWidth: 1152,
  defaultHeight: 768,
  note: "LTX-2.5: opis albo obraz → wideo z dźwiękiem, 24 fps, 1–30 s w jednym przejściu (bez sklejania). Wymiary co 64 px. 5 s w 1152×768 trwa około minuty.",
} as const;

/** Wymiar LTX-2.5: wielokrotność 64 w granicach UI. */
export function snapLtxSize(value: number, max: number = LTX_UI_LIMITS.maxWidth): number {
  const step = LTX_UI_LIMITS.sizeStep;
  const v = Math.round((Number.isFinite(value) ? value : step) / step) * step;
  return Math.min(max, Math.max(256, v));
}

/** Zmierzone na Legionie w 1152×768: [sekundy filmu, sekundy liczenia]. */
const LTX_MEASURED: ReadonlyArray<readonly [number, number]> = [
  [1, 40], [5, 75], [10, 150], [20, 280], [30, 480],
];

/** Ile mniej więcej potrwa film LTX-2.5 (minuty, co pół). */
export function ltxEstimateMinutes(durationSec: number, width: number, height: number): number {
  const d = clampLtxDuration(durationSec);
  const i = Math.max(1, LTX_MEASURED.findIndex(([s]) => s >= d));
  const [s0, t0] = LTX_MEASURED[i - 1]!;
  const [s1, t1] = LTX_MEASURED[i]!;
  const seconds = (t0 + ((d - s0) / (s1 - s0)) * (t1 - t0)) * ((width * height) / LTX_UI_LIMITS.comfortPixels);
  return Math.max(0.5, Math.round(seconds / 30) / 2);
}

/** Czas LTX-2.5: pełne sekundy 1–30. */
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

export const VIDEO_ENGINE_IDS = ["ltx", "wan"] as const satisfies readonly VideoEngineId[];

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
  return value === "wan" || value === "ltx";
}

/** Silniki, które idą przez pipeline odcinków (tylko Wan; LTX-2.5 to jedno przejście). */
export function isChunkedVideoEngine(value: VideoEngineId): value is "wan" {
  return value === "wan";
}
