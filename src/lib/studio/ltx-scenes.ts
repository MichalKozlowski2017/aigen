import { LTX_UI_LIMITS, clampLtxDuration, ltxFramesForDuration } from "./video-engines";
import { singleChunkPlan, type ChunkPlan, type ChunkSpec } from "./wan-chunks";

/**
 * Wspólne klatki sąsiednich scen (8n + 1, tyle przyjmuje VAE). Nowa scena dostaje ostatnią
 * sekundę obrazu i dźwięku poprzedniej, więc przejmuje ruch, światło i rytm muzyki.
 */
export const LTX_SCENE_OVERLAP = 25;
const SCENE_SEC = 20;

/** Plan filmu LTX-2.5: do 30 s jedno przejście, dłużej 2–3 sceny po najwyżej 20 s. */
export function planLtxScenes(durationSec: number | undefined): ChunkPlan {
  const fps = LTX_UI_LIMITS.defaultFps;
  const total = clampLtxDuration(durationSec);
  const frames = ltxFramesForDuration(total);
  if (total <= LTX_UI_LIMITS.singlePassSec) return singleChunkPlan(frames, fps);

  const count = Math.ceil(total / SCENE_SEC);
  const chunks: ChunkSpec[] = Array.from({ length: count }, (_, index) => {
    const visible = Math.floor(total / count) + (index < total % count ? 1 : 0);
    // Kolejne sceny liczą o sekundę więcej: tę pierwszą, wspólną, wycina sklejanie.
    const length = (visible + (index > 0 ? 1 : 0)) * fps + 1;
    return { index, length, uniqueFrames: length - (index > 0 ? LTX_SCENE_OVERLAP : 0) };
  });
  return {
    chunks,
    chunkCount: count,
    totalUniqueFrames: frames,
    effectiveDurationSec: Math.round((frames / fps) * 100) / 100,
    fps,
    overlap: LTX_SCENE_OVERLAP,
    maxPerChunk: Math.max(...chunks.map((c) => c.length)),
    chunked: true,
  };
}

/** Sekundy, które model liczy dla tego odcinka. */
export const ltxChunkSeconds = (chunk: ChunkSpec): number =>
  (chunk.length - 1) / LTX_UI_LIMITS.defaultFps;

/** Od której do której sekundy filmu trwa każda scena. */
export function ltxSceneTimes(plan: ChunkPlan): Array<{ from: number; to: number }> {
  let from = 0;
  return plan.chunks.map((c) => {
    const to = from + Math.floor(c.uniqueFrames / plan.fps);
    const time = { from, to };
    from = to;
    return time;
  });
}

/** Zmierzone na Legionie w 1152×768: [sekundy filmu, sekundy liczenia]. */
const LTX_MEASURED: ReadonlyArray<readonly [number, number]> = [
  [1, 40], [5, 75], [10, 150], [20, 280], [30, 480],
];

/** Ile mniej więcej potrwa film LTX-2.5 (minuty, co pół). */
export function ltxEstimateMinutes(durationSec: number, width: number, height: number): number {
  const seconds =
    planLtxScenes(durationSec).chunks.reduce((sum, c) => sum + ltxPassSeconds(ltxChunkSeconds(c)), 0) *
    ((width * height) / LTX_UI_LIMITS.comfortPixels);
  return Math.max(0.5, Math.round(seconds / 30) / 2);
}

function ltxPassSeconds(d: number): number {
  const i = Math.max(1, LTX_MEASURED.findIndex(([s]) => s >= d));
  const [s0, t0] = LTX_MEASURED[i - 1]!;
  const [s1, t1] = LTX_MEASURED[i]!;
  return t0 + ((d - s0) / (s1 - s0)) * (t1 - t0);
}
