import { z } from "zod";
import { PROMPT_MAX } from "./defaults";
import { IMAGE_DIMENSION_MAX } from "./image-presets";
import { PROMPT_STYLE_IDS } from "./prompt-styles";
import { SHOT_LIMITS } from "./shot-film";
import { VIDEO_ENGINE_IDS } from "./video-engines";

/** Pod tym identyfikatorem przeglądarka nasłuchuje postępu swojego zadania. */
export const CLIENT_ID_PATTERN = /^aigen-[a-z0-9-]{8,64}$/;

export const generateBodySchema = z.object({
  kind: z.enum(["image", "video"]).default("image"),
  prompt: z.string().min(1).max(PROMPT_MAX),
  negativePrompt: z.string().max(4000).optional().default(""),
  /** LTX-2.5 powyżej 30 s: opisy kolejnych scen (pierwszą opisuje prompt). */
  scenes: z.array(z.string().trim().min(1).max(PROMPT_MAX)).max(2).optional(),
  /** Silnik obrazu. Formularz wideo go nie ma, więc puste = brak wyboru. */
  model: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).max(260).optional()
  ),
  width: z.number().int().min(256).max(IMAGE_DIMENSION_MAX).optional(),
  height: z.number().int().min(256).max(IMAGE_DIMENSION_MAX).optional(),
  seed: z.number().int().min(-1).max(2_147_483_647).optional(),
  batch: z.number().int().min(1).max(4).optional().default(1),
  steps: z.number().int().min(1).max(60).optional(),
  cfg: z.number().min(1).max(30).optional(),
  /** Sekundy klipu — tylko video (LTX-2.5: 1–60 s, powyżej 30 s scenami; Wan: do 60 s odcinkami) */
  durationSec: z.number().min(1).max(60).optional(),
  fps: z.number().int().min(1).max(30).optional(),
  /** Nazwa pliku w ComfyUI input (po uploadzie lub już obecna) */
  startImage: z.string().max(500).optional(),
  /** Dokładna lokalizacja z galerii Comfy (/view) — unikamy zgadywania subfolderów */
  startImageSource: z
    .object({
      filename: z.string().min(1).max(500),
      subfolder: z.string().max(500).optional().default(""),
      type: z.string().max(40).optional().default("output"),
    })
    .optional(),
  /**
   * Rozpisywanie promptu modelem językowym w ComfyUI: FLUX 3 (Qwen 3.5 9B upsampler)
   * i LTX-2.5 (Gemma 4 E2B). Domyślnie włączone.
   */
  upsample: z.boolean().optional().default(true),
  /** Style dopisywane do prompta obrazu (fotorealizm itd.). */
  styles: z.array(z.enum(PROMPT_STYLE_IDS)).optional().default([]),
  /**
   * Silnik wideo: ltx | wan. Nieznana wartość (np. dawny silnik zapisany w przeglądarce)
   * jest pomijana, wtedy obowiązuje domyślny LTX-2.5.
   */
  videoEngine: z.preprocess(
    (value) =>
      (VIDEO_ENGINE_IDS as readonly unknown[]).includes(value) ? value : undefined,
    z.enum(VIDEO_ENGINE_IDS).optional()
  ),
  /** Po stitch: Comfy RIFE 16→24 (graceful jeśli node brak) */
  postRife: z.boolean().optional().default(false),
  /** Po stitch: RealESRGAN / upscale 2× (graceful) */
  postUpscale: z.boolean().optional().default(false),
  /** Długość jednego odcinka w klatkach (Wan 4n+1 ≤81 / LTX-2.5 24·s+1 ≤241) */
  ltxChunkLength: z.number().int().min(9).max(241).optional(),
  /**
   * Preferowany max klatek/chunk przy planowaniu (Wan).
   * Fast default 81; Quality720 65; smoke 33. UI opcja nie psuje short smoke.
   */
  maxPerChunk: z.number().int().min(17).max(81).optional(),
  /**
   * Orientacja UI: Auto (z obrazu/dims) | Pion | Poziom.
   * Wymusza 480×832 / 832×480 (Wan 2.2) albo 768×1152 / 1152×768 (LTX-2.5).
   */
  orientation: z.enum(["auto", "portrait", "landscape"]).optional(),
  /** Zapisz ostatnią klatkę (SaveImage) do kontynuacji chunków */
  ltxSaveTail: z.boolean().optional().default(false),
  clientId: z.string().regex(CLIENT_ID_PATTERN).optional(),
  /** Indeks chunka (prefix plików) */
  ltxChunkIndex: z.number().int().min(0).max(64).optional(),
});

export const stitchBodySchema = z.object({
  clips: z
    .array(
      z.object({
        filename: z.string().min(1).max(500),
        subfolder: z.string().max(500).optional().default(""),
        type: z.string().max(40).optional().default("output"),
      })
    )
    .min(2)
    .max(64),
  fps: z.number().int().min(1).max(60).default(24),
  /** Ile pierwszych klatek pominąć w clipach 2…N (overlap) */
  overlapFrames: z.number().int().min(0).max(8).default(1),
  filenamePrefix: z.string().max(120).optional().default("studio/video-wan-stitched"),
});

const insideFolder = (path: string) => !path.split(/[\\/]/).includes("..");
const fileRefSchema = z.object({
  filename: z.string().min(1).max(500).refine(insideFolder),
  subfolder: z.string().max(500).refine(insideFolder).optional().default(""),
  type: z.string().max(40).optional().default("output"),
});
const shotSec = z.number().int().min(SHOT_LIMITS.minSec).max(SHOT_LIMITS.maxSec);
const shotOrientation = z.enum(["portrait", "landscape"]);

/** Ujęcia do policzenia; każde × versions staje się osobnym zadaniem LTX-2.5. */
export const shotsBodySchema = z.object({
  look: z.string().max(2000).default(""),
  orientation: shotOrientation,
  versions: z.number().int().min(1).max(SHOT_LIMITS.maxVersions),
  shots: z
    .array(
      z.object({
        /** Z wstawionymi opisami postaci, dlatego dłuższy niż pole w formularzu. */
        text: z.string().trim().min(1).max(PROMPT_MAX * 3),
        /** Miejsce i światło sceny, do której należy ujęcie. */
        scene: z.string().max(2000).optional().default(""),
        durationSec: shotSec,
        startImage: z.string().max(500).optional(),
        startImageSource: fileRefSchema.optional(),
      })
    )
    .min(1)
    .max(SHOT_LIMITS.batch),
  clientId: z.string().regex(CLIENT_ID_PATTERN),
});

/** Sklejenie wybranych wersji. `film` to formularz, który wraca z metadanych pliku. */
export const filmBodySchema = z.object({
  clips: z.array(fileRefSchema.extend({ durationSec: shotSec })).min(1).max(SHOT_LIMITS.maxShots),
  sound: z.boolean(),
  music: z.object({ prompt: z.string().trim().min(1).max(1000), bpm: z.number().int().min(40).max(200) }).nullable(),
  orientation: shotOrientation,
  film: z.object({
    look: z.string().max(2000),
    characters: z.string().max(8000),
    versions: z.number().int(),
    scenes: z.array(z.object({ title: z.string().max(500), look: z.string().max(2000) })).max(SHOT_LIMITS.maxShots).optional(),
    shots: z
      .array(
        z.object({
          text: z.string().max(PROMPT_MAX),
          durationSec: shotSec,
          startImage: z.string().max(500).optional(),
          scene: z.number().int().min(0).max(SHOT_LIMITS.maxShots).optional(),
        })
      )
      .max(SHOT_LIMITS.maxShots),
  }),
  clientId: z.string().regex(CLIENT_ID_PATTERN),
});

export const cancelBodySchema = z.object({
  ids: z.array(z.string().min(1).max(100)).min(1).max(SHOT_LIMITS.maxShots * SHOT_LIMITS.maxVersions * 2),
});

export type GenerateBody = z.infer<typeof generateBodySchema>;

export const loginBodySchema = z.object({
  password: z.string().min(1).max(200),
});

export const downloadBodySchema = z.object({
  modelId: z.string().min(1).max(120),
});

export const galleryQuerySchema = z.object({
  kind: z.enum(["all", "image", "video"]).optional().default("all"),
  limit: z.coerce.number().int().min(1).max(120).optional().default(60),
  offset: z.coerce.number().int().min(0).max(500).optional().default(0),
  /** Cache bust + ponowny odczyt indeksu (przycisk Odśwież). */
  refresh: z
    .union([z.literal("1"), z.literal("true"), z.literal("yes"), z.boolean()])
    .optional()
    .transform((v) => v === true || v === "1" || v === "true" || v === "yes"),
});

export type ShotsBody = z.infer<typeof shotsBodySchema>;
export type FilmBody = z.infer<typeof filmBodySchema>;
