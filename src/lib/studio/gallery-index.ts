import {
  fetchComfyViewText,
  uploadFileToComfy,
} from "./comfy-client";
import { normalizeComfyMediaRef, type ComfyMediaRef } from "./comfy-media";

/** Trwały indeks galerii w Comfy `input/` — przeżywa wipe `/history` po restarcie. */
export const GALLERY_INDEX_FILENAME = "aigen-gallery-index.json";
/**
 * Wyczyszczona galeria: pliki zostają na dysku, a panel ukrywa wszystko, co powstało do
 * `clearedAt`, oraz pozycje z `hidden`. Sama data nie wystarczy, bo obserwator na Legionie
 * po restarcie dopisuje stare filmy z nową datą. Usunięcie pliku przywraca listę.
 */
export const GALLERY_CLEARED_FILENAME = "aigen-gallery-cleared.json";
/** Jeden długi film to nawet 240 klipów. Ta sama liczba jest w workerze. */
const GALLERY_INDEX_MAX = 1000;
const INDEX_VERSION = 1;
/** Krótki cache odczytu indeksu (Vercel + tunel) — unikaj /view na każdy filtr UI. */
const INDEX_CACHE_TTL_MS = 15_000;

type GalleryState = {
  items: GalleryIndexEntry[];
  cleared: GalleryCleared | null;
};

type IndexCache = GalleryState & { at: number };

declare global {
  var __aigenGalleryIndexCache: IndexCache | undefined;
}

function indexCacheGet(): GalleryState | null {
  const c = globalThis.__aigenGalleryIndexCache;
  if (!c) return null;
  if (Date.now() - c.at > INDEX_CACHE_TTL_MS) return null;
  return c;
}

function indexCacheSet(state: GalleryState): void {
  globalThis.__aigenGalleryIndexCache = { at: Date.now(), ...state };
}

/** Wymuś ponowny odczyt indeksu (przycisk Odśwież / po zapisie). */
export function invalidateGalleryIndexCache(): void {
  globalThis.__aigenGalleryIndexCache = undefined;
}

export type GalleryIndexEntry = ComfyMediaRef & {
  mtimeMs?: number;
};

export type GalleryCleared = { clearedAt: number; hidden: Set<string> };

type GalleryIndexFile = {
  version: number;
  updatedAt: number;
  items: GalleryIndexEntry[];
};

function entryKey(e: ComfyMediaRef): string {
  return `${e.type}/${e.subfolder}/${e.filename}`;
}

function normalizeEntry(
  raw: Partial<GalleryIndexEntry> | null | undefined
): GalleryIndexEntry | null {
  if (!raw?.filename || typeof raw.filename !== "string") return null;
  const ref = normalizeComfyMediaRef(
    raw.filename,
    raw.subfolder ?? "",
    raw.type ?? "output"
  );
  const mtimeMs =
    typeof raw.mtimeMs === "number" && Number.isFinite(raw.mtimeMs)
      ? raw.mtimeMs
      : undefined;
  return { ...ref, mtimeMs };
}

export function parseGalleryIndex(raw: string): GalleryIndexEntry[] {
  try {
    const data = JSON.parse(raw) as Partial<GalleryIndexFile>;
    if (!data || !Array.isArray(data.items)) return [];
    const out: GalleryIndexEntry[] = [];
    const seen = new Set<string>();
    for (const item of data.items) {
      const n = normalizeEntry(item);
      if (!n) continue;
      const key = entryKey(n);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(n);
    }
    return out;
  } catch {
    return [];
  }
}

export function parseGalleryCleared(raw: string | null): GalleryCleared | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as { clearedAt?: unknown; hidden?: unknown };
    if (typeof data?.clearedAt !== "number") return null;
    const hidden = Array.isArray(data.hidden) ? data.hidden.filter((k) => typeof k === "string") : [];
    return { clearedAt: data.clearedAt, hidden: new Set(hidden) };
  } catch {
    return null;
  }
}

export function dropCleared(
  items: GalleryIndexEntry[],
  cleared: GalleryCleared | null
): GalleryIndexEntry[] {
  if (!cleared) return items;
  return items.filter((e) => (e.mtimeMs ?? 0) > cleared.clearedAt && !cleared.hidden.has(entryKey(e)));
}

/**
 * Odczyt indeksu z Comfy input przez `/view` (tunel).
 * Brak pliku (404) → []; błąd sieci/timeout → rzuca (żeby galeria mogła
 * pokazać „indeks: …” zamiast cicho wracać pustą listę).
 */
export async function loadGalleryState(options?: {
  bypassCache?: boolean;
}): Promise<GalleryState> {
  if (!options?.bypassCache) {
    const cached = indexCacheGet();
    if (cached) return cached;
  }
  const read = (filename: string) =>
    fetchComfyViewText(filename, "", "input", {
      timeoutMs: 12_000,
      minBytes: 2,
      throwOnError: true,
    });
  const [index, clearedFile] = await Promise.all([
    read(GALLERY_INDEX_FILENAME),
    read(GALLERY_CLEARED_FILENAME),
  ]);
  const cleared = parseGalleryCleared(clearedFile);
  const state = { items: index ? dropCleared(parseGalleryIndex(index), cleared) : [], cleared };
  indexCacheSet(state);
  return state;
}

export async function loadGalleryIndex(options?: {
  bypassCache?: boolean;
}): Promise<GalleryIndexEntry[]> {
  return (await loadGalleryState(options)).items;
}

/**
 * Dopisz / odśwież wpisy w indeksie (najnowsze pierwsze, max N).
 * Best-effort — błędy Comfy nie rzucają.
 */
export async function recordGalleryOutputs(
  refs: Array<Partial<GalleryIndexEntry> | ComfyMediaRef>
): Promise<{ ok: boolean; count: number; error?: string }> {
  const incoming: GalleryIndexEntry[] = [];
  const now = Date.now();
  for (const ref of refs) {
    const mtimeMs =
      "mtimeMs" in ref && typeof ref.mtimeMs === "number"
        ? ref.mtimeMs
        : now;
    const n = normalizeEntry({ ...ref, mtimeMs });
    if (n) incoming.push(n);
  }
  if (incoming.length === 0) {
    return { ok: true, count: 0 };
  }

  try {
    // Zawsze świeży odczyt przed merge — unikaj stale cache przy zapisie
    const { items: existing, cleared } = await loadGalleryState({ bypassCache: true });
    const byKey = new Map<string, GalleryIndexEntry>();
    for (const e of existing) byKey.set(entryKey(e), e);
    for (const e of incoming) byKey.set(entryKey(e), e);

    const items = dropCleared(Array.from(byKey.values()), cleared)
      .sort((a, b) => (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0))
      .slice(0, GALLERY_INDEX_MAX);

    const payload: GalleryIndexFile = {
      version: INDEX_VERSION,
      updatedAt: now,
      items,
    };
    const blob = new Blob([JSON.stringify(payload)], {
      type: "application/octet-stream",
    });
    await uploadFileToComfy(blob, GALLERY_INDEX_FILENAME, {
      overwrite: true,
      type: "input",
    });
    indexCacheSet({ items, cleared });
    return { ok: true, count: items.length };
  } catch (err) {
    invalidateGalleryIndexCache();
    return {
      ok: false,
      count: 0,
      error: err instanceof Error ? err.message : "gallery index write failed",
    };
  }
}
