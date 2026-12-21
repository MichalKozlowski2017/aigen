/**
 * Silniki obrazu Studio (Legion, RTX 5080 16 GB):
 * - FLUX 3 Klein (domyślny) — szybki, z rozpisywaniem promptu (Qwen 3.5 9B upsampler)
 * - MOSS-Image — z negatywem, dobry w scenach z tekstem i wieloma postaciami
 * - Flux.2 Dev — najwolniejszy; licencja tylko do użytku niekomercyjnego
 */

export type ImageEngine = "flux3" | "moss" | "flux2";

export const IMAGE_ENGINE_IDS = ["flux3", "moss", "flux2"] as const satisfies readonly ImageEngine[];

export const DEFAULT_IMAGE_ENGINE: ImageEngine = "flux3";

/** FLUX 3 Klein (int8 convrot, Comfy-Org). */
export const FLUX3_FILES = {
  unet: "flux3-image-klein-int8-convrot.safetensors",
  textEncoder: "qwen3vl_4b_int8_convrot.safetensors",
  upsampler: "qwen3.5_9b_flux3_prompt_upsampler_w4a8.safetensors",
  vae: "flux2-vae.safetensors",
} as const;

/** MOSS-Image SFT (int8 convrot). */
export const MOSS_FILES = {
  unet: "moss_image_sft_int8_convrot.safetensors",
  textEncoder: "qwen3.5_9b_int8_convrot.safetensors",
  vae: "flux2-vae_small.safetensors",
} as const;

/** Flux.2 Dev (fp8 mixed). Pliki można nadpisać przez STUDIO_FLUX_* (env). */
export const DEFAULT_FLUX_UNET = "flux2_dev_fp8mixed.safetensors";
export const DEFAULT_FLUX_CLIP = "mistral_3_small_flux2_fp8.safetensors";
export const DEFAULT_FLUX_VAE = "flux2-vae.safetensors";
export const DEFAULT_FLUX_WEIGHT_DTYPE = "default";
export const DEFAULT_FLUX_CLIP_TYPE = "flux2";

export type ImageEngineSpec = {
  id: ImageEngine;
  label: string;
  blurb: string;
  defaultSteps: number;
  /** cfg (FLUX 3, MOSS) albo guidance (Flux.2) */
  defaultCfg: number;
  /** Czy model ma opcję rozpisywania promptu */
  supportsUpsample: boolean;
  /** Czy model używa negatywnego promptu */
  supportsNegative: boolean;
};

export const IMAGE_ENGINES: readonly ImageEngineSpec[] = [
  {
    id: "flux3",
    label: "FLUX 3 Klein",
    blurb:
      "Domyślny. Kilka sekund na obraz 1024², rozpisywanie promptu w ComfyUI (Qwen 3.5 9B).",
    defaultSteps: 16,
    defaultCfg: 1,
    supportsUpsample: true,
    supportsNegative: false,
  },
  {
    id: "moss",
    label: "MOSS-Image",
    blurb: "Około 15 s. Ma negatywny prompt, dobrze trzyma tekst i układ sceny.",
    defaultSteps: 25,
    defaultCfg: 2.5,
    supportsUpsample: false,
    supportsNegative: true,
  },
  {
    id: "flux2",
    label: "Flux.2 Dev",
    blurb:
      "Najwolniejszy (około minuty). Licencja tylko do użytku niekomercyjnego.",
    defaultSteps: 20,
    defaultCfg: 4,
    supportsUpsample: false,
    supportsNegative: false,
  },
];

const IMAGE_ENGINE_BY_ID = new Map<ImageEngine, ImageEngineSpec>(
  IMAGE_ENGINES.map((spec) => [spec.id, spec])
);

export function getImageEngine(id: ImageEngine): ImageEngineSpec {
  return IMAGE_ENGINE_BY_ID.get(id) ?? IMAGE_ENGINES[0]!;
}

export function isImageEngine(value: unknown): value is ImageEngine {
  return typeof value === "string" && IMAGE_ENGINE_BY_ID.has(value as ImageEngine);
}

function trimOrUndefined(value: string | undefined): string | undefined {
  const t = value?.trim();
  return t ? t : undefined;
}

export function getFluxUnetName(): string {
  return trimOrUndefined(process.env.STUDIO_FLUX_UNET) ?? DEFAULT_FLUX_UNET;
}

export function getFluxClipName(): string {
  return trimOrUndefined(process.env.STUDIO_FLUX_CLIP) ?? DEFAULT_FLUX_CLIP;
}

export function getFluxVaeName(): string {
  return trimOrUndefined(process.env.STUDIO_FLUX_VAE) ?? DEFAULT_FLUX_VAE;
}

export function getFluxWeightDtype(): string {
  return (
    trimOrUndefined(process.env.STUDIO_FLUX_WEIGHT_DTYPE) ??
    DEFAULT_FLUX_WEIGHT_DTYPE
  );
}

/**
 * Model z formularza → silnik. Puste = FLUX 3.
 * Stare wartości: „flux” i nazwy plików flux2_* → Flux.2 Dev.
 */
export function resolveImageEngine(model: string | undefined | null): ImageEngine {
  const m = model?.trim().toLowerCase() ?? "";
  if (!m) return DEFAULT_IMAGE_ENGINE;
  if (isImageEngine(m)) return m;
  if (m.includes("moss")) return "moss";
  if (m.includes("flux3") || m.includes("flux-3") || m.includes("klein")) {
    return "flux3";
  }
  if (m === "flux" || m.includes("flux2") || m.includes("flux.2")) return "flux2";
  return DEFAULT_IMAGE_ENGINE;
}

export type ImageModelOption = {
  value: ImageEngine;
  label: string;
  engine: ImageEngine;
};

export const IMAGE_MODEL_OPTIONS: ImageModelOption[] = IMAGE_ENGINES.map(
  (spec) => ({ value: spec.id, label: spec.label, engine: spec.id })
);

/** Proporcje dla upsamplera FLUX 3 („TARGET CANVAS: 3:2”). */
export function aspectLabel(width: number, height: number): string {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const d = gcd(w, h);
  return `${w / d}:${h / d}`;
}

/**
 * Wagi obrazu i wideo nie mieszczą się naraz w 64 GB RAM Legiona:
 * przy zmianie Obraz↔Wideo Studio samo zwalnia modele (soft unload).
 */
export const IMAGE_VIDEO_RAM_TIP =
  "Tip RAM (~64 GB): przy zmianie Obraz↔Wideo Studio samo zwalnia modele (soft unload); możesz też kliknąć „Zwolnij modele”. Seria samych obrazów albo samych wideo idzie bez przeładowań.";
