import {
  WAN_UI_LIMITS,
  effectiveDurationSec,
  snapWanLength,
} from "./video-engines";

export const WAN_CHUNK_OVERLAP = 1;

export type ChunkSpec = {
  /** Indeks 0-based */
  index: number;
  /** Długość odcinka w klatkach (Wan: 4n+1) */
  length: number;
  /** Unikalne klatki po sklejeniu (odcinek 0 = length, kolejne = length − overlap) */
  uniqueFrames: number;
};

export type ChunkPlan = {
  chunks: ChunkSpec[];
  chunkCount: number;
  /** Suma unikalnych klatek po sklejeniu z overlap */
  totalUniqueFrames: number;
  effectiveDurationSec: number;
  fps: number;
  overlap: number;
  maxPerChunk: number;
  /** true gdy >1 odcinek */
  chunked: boolean;
};

export type WanChunkPlan = ChunkPlan;
export type WanChunkSpec = ChunkSpec;

/** Plan z jednym odcinkiem (LTX-2.5: całe wideo w jednym przejściu). */
export function singleChunkPlan(length: number, fps: number): ChunkPlan {
  return {
    chunks: [{ index: 0, length, uniqueFrames: length }],
    chunkCount: 1,
    totalUniqueFrames: length,
    effectiveDurationSec: effectiveDurationSec(length, fps),
    fps,
    overlap: 0,
    maxPerChunk: length,
    chunked: false,
  };
}

/**
 * Dzieli żądane klatki Wan na odcinki ≤ SAFE max (4n+1, default 81)
 * z overlap 1 (ostatnia klatka odcinka startuje następny).
 */
export function planWanChunks(
  requestedFrames: number,
  fps: number,
  options?: { maxPerChunk?: number; overlap?: number }
): WanChunkPlan {
  const maxPerChunk = options?.maxPerChunk ?? WAN_UI_LIMITS.maxLength;
  const overlap = options?.overlap ?? WAN_CHUNK_OVERLAP;
  const target = Math.max(WAN_UI_LIMITS.minLength, Math.round(requestedFrames));

  if (target <= maxPerChunk) {
    const length = snapWanLength(target);
    return {
      chunks: [{ index: 0, length, uniqueFrames: length }],
      chunkCount: 1,
      totalUniqueFrames: length,
      effectiveDurationSec: effectiveDurationSec(length, fps),
      fps,
      overlap,
      maxPerChunk,
      chunked: false,
    };
  }

  const chunks: WanChunkSpec[] = [];
  let remaining = target;

  while (remaining > 0) {
    const isFirst = chunks.length === 0;
    let length: number;
    let unique: number;

    if (isFirst) {
      if (remaining <= maxPerChunk) {
        length = snapWanLength(remaining);
        unique = length;
      } else {
        length = maxPerChunk;
        unique = length;
      }
    } else {
      const need = remaining + overlap;
      if (need <= maxPerChunk) {
        length = snapWanLength(need);
        unique = Math.max(0, length - overlap);
      } else {
        length = maxPerChunk;
        unique = length - overlap;
      }
    }

    chunks.push({ index: chunks.length, length, uniqueFrames: unique });
    remaining -= unique;
    if (chunks.length > 64) break;
  }

  const totalUniqueFrames = chunks.reduce((s, c) => s + c.uniqueFrames, 0);
  return {
    chunks,
    chunkCount: chunks.length,
    totalUniqueFrames,
    effectiveDurationSec: effectiveDurationSec(totalUniqueFrames, fps),
    fps,
    overlap,
    maxPerChunk,
    chunked: chunks.length > 1,
  };
}
