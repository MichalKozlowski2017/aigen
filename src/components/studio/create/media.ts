import { IMAGE_ENGINES } from "@/lib/studio/image-engines";
import { IMAGE_FORMAT_PRESETS } from "@/lib/studio/image-presets";
import { PROMPT_STYLES } from "@/lib/studio/prompt-styles";
import type { JobTiming } from "@/lib/studio/job-timing";
import type { GalleryItem, Recipe } from "@/lib/studio/types";
import { readJson, writeJson } from "../ui/client";

export type MediaRef = {
  filename: string;
  subfolder: string;
  type: string;
  /** Bezpośredni adres (np. sklejony film); bez niego plik idzie przez /api/comfy-view. */
  url?: string;
};

/** Jeden wynik: plik razem z ustawieniami, z których powstał. */
export type StudioItem = {
  id: string;
  ref: MediaRef;
  kind: "image" | "video";
  recipe: Recipe | null;
  /** Opis po rozwinięciu przez model językowy (gdy był). */
  expandedPrompt?: string | null;
  finishedAt?: number | null;
  /** Gotowe adresy z galerii (lokalny dysk nie przechodzi przez /api/comfy-view). */
  url?: string;
  thumb?: string;
};

export const isVideoFile = (name: string) => /\.(mp4|webm|mov|mkv)$/i.test(name);
export const isImageFile = (name: string) => /\.(png|jpe?g|webp|gif)$/i.test(name);

export function mediaUrl(ref: MediaRef, preview = false): string {
  if (ref.url) return ref.url;
  const q = new URLSearchParams({
    filename: ref.filename,
    subfolder: ref.subfolder || "",
    type: ref.type || "output",
  });
  if (preview) q.set("preview", "1");
  return `/api/comfy-view?${q.toString()}`;
}

export const itemUrl = (item: StudioItem) => item.url ?? mediaUrl(item.ref);
export const itemThumb = (item: StudioItem) =>
  item.thumb ??
  (item.url ? item.url : mediaUrl(item.ref, item.kind === "image" && !item.ref.url));

export function toStudioItem(
  ref: MediaRef,
  recipe: Recipe | null,
  extra?: Partial<StudioItem>
): StudioItem | null {
  const kind = isVideoFile(ref.filename) ? "video" : isImageFile(ref.filename) ? "image" : null;
  if (!kind) return null;
  return { id: `${ref.type}/${ref.subfolder}/${ref.filename}`, ref, kind, recipe, ...extra };
}

export function galleryToStudioItem(item: GalleryItem): StudioItem | null {
  if (item.kind !== "image" && item.kind !== "video") return null;
  const ref: MediaRef = item.comfy
    ? { ...item.comfy }
    : { filename: item.name, subfolder: "", type: "output", url: item.url };
  return {
    id: item.id,
    ref,
    kind: item.kind,
    recipe: null,
    finishedAt: item.mtimeMs,
    url: item.url,
    thumb: item.kind === "image" ? (item.thumbUrl ?? item.url) : item.url,
  };
}

export async function downloadMedia(url: string, filename: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Nie udało się pobrać pliku (${res.status})`);
  const objectUrl = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename || "aigen";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 2000);
}

const ENGINE_LABELS: Record<string, string> = {
  ...Object.fromEntries(IMAGE_ENGINES.map((e) => [e.id, e.label])),
  ltx: "LTX-2.5",
  wan: "Wan 2.2",
};

export const engineLabel = (engine: string | undefined | null) =>
  engine ? (ENGINE_LABELS[engine] ?? engine) : "";

export const styleLabels = (recipe: Recipe | null) =>
  PROMPT_STYLES.filter((s) => recipe?.styles?.includes(s.id)).map((s) => s.label);

/** „16:9” dla znanych formatów, inaczej skrócony ułamek. */
export function ratioLabel(width?: number, height?: number): string {
  if (!width || !height) return "";
  for (const preset of IMAGE_FORMAT_PRESETS) {
    if (Object.values(preset.sizes).some((s) => s.width === width && s.height === height)) {
      return preset.ratio;
    }
  }
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const d = gcd(width, height);
  const label = `${width / d}:${height / d}`;
  return label.length <= 5 ? label : "";
}

export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** „8 s”, „1 min 05 s”. */
export function formatDuration(ms: number): string {
  if (ms < 950) return "<1 s";
  const s = Math.round(ms / 1000);
  if (s >= 3600) return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")} min`;
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

/** Dokładny czas po zakończeniu: „7,2 s”, „1 min 05,3 s”. */
export function formatExact(ms: number): string {
  const tenths = Math.round(ms / 100);
  const min = Math.floor(tenths / 600);
  const sec = ((tenths % 600) / 10).toFixed(1).replace(".", ",");
  return min > 0 ? `${min} min ${sec.padStart(4, "0")} s` : `${sec} s`;
}

/** Czasy ostatnich wyników pamięta przeglądarka, w której powstały. */
const TIMING_KEY = "aigen.timing";
const TIMING_MAX = 60;
const timingId = (ref: MediaRef) => `${ref.subfolder || ""}/${ref.filename}`;

export function saveTiming(refs: MediaRef[], timing: JobTiming): void {
  const all = Object.entries(readJson<Record<string, JobTiming>>(TIMING_KEY) ?? {});
  const ids = new Set(refs.map(timingId));
  const kept = all.filter(([id]) => !ids.has(id)).slice(-(TIMING_MAX - ids.size));
  writeJson(TIMING_KEY, Object.fromEntries([...kept, ...[...ids].map((id) => [id, timing] as const)]));
}

export const readTiming = (item: StudioItem): JobTiming | null =>
  readJson<Record<string, JobTiming>>(TIMING_KEY)?.[timingId(item.ref)] ?? null;

/** Krótka metryczka wyniku: model, wymiary, czas filmu. Seed pokazujemy osobno. */
export function recipeFacts(recipe: Recipe | null): string[] {
  if (!recipe) return [];
  const facts = [engineLabel(recipe.engine)];
  if (recipe.width && recipe.height) facts.push(`${recipe.width} × ${recipe.height}`);
  if (recipe.kind === "video" && recipe.durationSec) facts.push(`${recipe.durationSec} s`);
  return facts.filter(Boolean);
}
