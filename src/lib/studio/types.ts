import type { PromptStyleId } from "./prompt-styles";

export type ComfyHealth = {
  online: boolean;
  url: string;
  latencyMs: number | null;
  error: string | null;
  system?: {
    devices?: unknown;
  };
};

export type GenerateKind = "image" | "video";

export type ShotFilmRecipe = {
  look: string;
  characters: string;
  versions: number;
  /** Brak w filmach sprzed podziału na sceny. */
  scenes?: Array<{ title: string; look: string }>;
  shots: Array<{
    text: string;
    durationSec: number;
    startImage?: string;
    /** Numer sceny w `scenes`. */
    scene?: number;
    /** Wersja, która weszła do filmu. */
    take?: { filename: string; subfolder: string; type: string };
  }>;
  music: { prompt: string; bpm: number } | null;
  /** Czy pod muzyką słychać dźwięki ujęć. */
  sound: boolean;
};

/** Ustawienia, z których powstał plik (patrz recipe.ts). */
export type Recipe = {
  aigenRecipe: 1;
  kind: GenerateKind;
  /** flux3 | moss | flux2 | ltx | wan */
  engine: string;
  /** Prompt tak, jak wpisał go użytkownik (bez stylów i tłumaczenia). */
  prompt: string;
  negativePrompt?: string;
  /** Opisy scen 2…N długiego filmu LTX-2.5. */
  scenes?: string[];
  /** Film sklejony z osobnych ujęć (shot-film.ts). */
  film?: ShotFilmRecipe;
  width?: number;
  height?: number;
  seed?: number;
  batch?: number;
  steps?: number;
  cfg?: number;
  upsample?: boolean;
  styles: PromptStyleId[];
  durationSec?: number;
  fps?: number;
  orientation?: string;
  startImage?: string;
  /** Odtworzony ze starego pliku: prompt może być już po tłumaczeniu, a słowa sprzeczne ze stylem usunięte. */
  partial?: boolean;
};

export type GalleryItem = {
  id: string;
  name: string;
  relativePath: string;
  mime: string;
  kind: "image" | "video" | "other";
  sizeBytes: number;
  mtimeMs: number;
  url: string;
  /** Lekki podgląd WebP (tylko obrazy z Comfy). */
  thumbUrl?: string;
  /** Skąd pochodzi wpis: lokalny OUTPUT_DIR albo historia/output Comfy przez tunel. */
  source?: "local" | "comfy";
  /** Pola Comfy /view — do ponownego użycia (np. start frame w wideo). */
  comfy?: {
    filename: string;
    subfolder: string;
    type: string;
  };
};

export type ModelType =
  | "checkpoint"
  | "unet"
  | "clip"
  | "lora"
  | "vae"
  | "other";

export type ModelCatalogEntry = {
  id: string;
  name: string;
  type: ModelType;
  filename: string;
  /** Podkatalog względem COMFYUI_MODELS_DIR, np. checkpoints */
  targetSubdir: string;
  downloadUrl: string;
  sizeHint: string;
  notes: string;
  vramHintGb?: number;
};

export type ModelStatus = "ready" | "missing" | "downloading" | "error";

export type ModelLibraryItem = ModelCatalogEntry & {
  status: ModelStatus;
  installedPath: string | null;
  downloadJobId: string | null;
  error: string | null;
  /** local = skan dysku; comfy = GET /models/{folder} przez COMFYUI_URL */
  source?: "local" | "comfy";
};

export type DownloadJob = {
  id: string;
  modelId: string;
  filename: string;
  targetPath: string;
  status: "queued" | "downloading" | "done" | "error";
  bytesReceived: number;
  bytesTotal: number | null;
  percent: number | null;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
};

export type StudioPublicConfig = {
  comfyUrl: string;
  /** true gdy COMFYUI_URL nie wskazuje na localhost (Vercel + tunel). */
  comfyRemote: boolean;
  modelsDirConfigured: boolean;
  outputDirConfigured: boolean;
  modelsDir: string | null;
  outputDir: string | null;
  passwordRequired: boolean;
  /** Domyślny model w UI Obraz (`flux` albo nazwa checkpointu). */
  defaultImageModel: string;
};
