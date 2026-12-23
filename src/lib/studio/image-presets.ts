/**
 * Presety formatu w panelu Obraz (FLUX 3, MOSS-Image, Flux.2): proporcje × wielkość.
 *
 * Szerokość i wysokość w formularzu idą krokiem 64. To wielokrotność kroku
 * EmptyFlux2LatentImage (16), którego używają wszystkie trzy modele, więc graf
 * tych rozmiarów nie odrzuca. 1920×1080 nie wchodzi, bo 1080 nie dzieli się przez 16.
 *
 * Wielkości: ~1, ~2 i ~4 MP. FLUX 3 Klein sprawdzony na Legionie do 2048×2048
 * i 2560×1408 (2026-12-23): kompozycja się nie rozpada, detalu jest wyraźnie więcej.
 */

export const IMAGE_DIMENSION_MIN = 256;
export const IMAGE_DIMENSION_MAX = 2560;
/** Krok inputów Szerokość/Wysokość w panelu Obraz. */
export const IMAGE_DIMENSION_STEP = 64;

export type ImageSizeTier = "standard" | "large" | "xl";

export const IMAGE_SIZE_TIERS: readonly {
  id: ImageSizeTier;
  label: string;
  blurb: string;
}[] = [
  { id: "standard", label: "Standard", blurb: "~1 MP · najszybciej" },
  { id: "large", label: "Duży", blurb: "~2 MP · więcej detalu" },
  { id: "xl", label: "Bardzo duży", blurb: "~4 MP · najwolniej" },
];

export type ImageFormatId =
  | "square"
  | "landscape-16x9"
  | "portrait-9x16"
  | "landscape-3x2"
  | "portrait-2x3"
  | "portrait-4x5";

type Size = { width: number; height: number };

export type ImageFormatPreset = {
  id: ImageFormatId;
  label: string;
  ratio: string;
  sizes: Record<ImageSizeTier, Size>;
};

export const IMAGE_FORMAT_PRESETS: readonly ImageFormatPreset[] = [
  {
    id: "square",
    label: "Kwadrat",
    ratio: "1:1",
    sizes: {
      standard: { width: 1024, height: 1024 },
      large: { width: 1536, height: 1536 },
      xl: { width: 2048, height: 2048 },
    },
  },
  {
    id: "landscape-16x9",
    label: "Poziom",
    ratio: "16:9",
    sizes: {
      standard: { width: 1344, height: 768 },
      large: { width: 2048, height: 1152 },
      xl: { width: 2560, height: 1408 },
    },
  },
  {
    id: "portrait-9x16",
    label: "Pion",
    ratio: "9:16",
    sizes: {
      standard: { width: 768, height: 1344 },
      large: { width: 1152, height: 2048 },
      xl: { width: 1408, height: 2560 },
    },
  },
  {
    id: "landscape-3x2",
    label: "Zdjęcie poziom",
    ratio: "3:2",
    sizes: {
      standard: { width: 1152, height: 768 },
      large: { width: 1920, height: 1280 },
      xl: { width: 2496, height: 1664 },
    },
  },
  {
    id: "portrait-2x3",
    label: "Zdjęcie pion",
    ratio: "2:3",
    sizes: {
      standard: { width: 768, height: 1152 },
      large: { width: 1280, height: 1920 },
      xl: { width: 1664, height: 2496 },
    },
  },
  {
    id: "portrait-4x5",
    label: "Portret",
    ratio: "4:5",
    sizes: {
      standard: { width: 1024, height: 1280 },
      large: { width: 1280, height: 1600 },
      xl: { width: 1792, height: 2240 },
    },
  },
];

export const DEFAULT_IMAGE_FORMAT: ImageFormatId = "square";
export const DEFAULT_IMAGE_SIZE_TIER: ImageSizeTier = "large";

export function getImageSize(format: ImageFormatId, tier: ImageSizeTier): Size {
  const preset = IMAGE_FORMAT_PRESETS.find((item) => item.id === format);
  if (!preset) {
    throw new Error(`Nieznany format obrazu: ${format}`);
  }
  return preset.sizes[tier];
}

/** Czy wymiar przejdzie input (krok 64) oraz latent EmptyFlux2LatentImage. */
export function isAcceptedImageDimension(value: number): boolean {
  return (
    Number.isInteger(value) &&
    value >= IMAGE_DIMENSION_MIN &&
    value <= IMAGE_DIMENSION_MAX &&
    value % IMAGE_DIMENSION_STEP === 0
  );
}

for (const preset of IMAGE_FORMAT_PRESETS) {
  for (const { width, height } of Object.values(preset.sizes)) {
    if (!isAcceptedImageDimension(width) || !isAcceptedImageDimension(height)) {
      throw new Error(
        `Preset ${preset.id} (${width}×${height}) nie jest wielokrotnością ${IMAGE_DIMENSION_STEP} w zakresie ${IMAGE_DIMENSION_MIN}–${IMAGE_DIMENSION_MAX}`
      );
    }
  }
}
