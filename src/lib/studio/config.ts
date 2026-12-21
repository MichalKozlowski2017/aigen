import { DEFAULT_IMAGE_ENGINE, resolveImageEngine } from "./image-engines";
import type { StudioPublicConfig } from "./types";

const DEFAULT_COMFY_URL = "http://127.0.0.1:8188";

function trimOrUndefined(value: string | undefined): string | undefined {
  const t = value?.trim();
  return t ? t : undefined;
}

/**
 * Adres ComfyUI z env COMFYUI_URL (bez końcowego „/”). Może mieć ścieżkę,
 * np. Tailscale Funnel `https://legion.<tailnet>.ts.net/<sekret>` — wszystkie
 * wywołania HTTP i WebSocket doklejają się do niej (`${base}/prompt`, `${base}/ws`).
 */
export function getComfyUrl(): string {
  return (trimOrUndefined(process.env.COMFYUI_URL) ?? DEFAULT_COMFY_URL).replace(
    /\/+$/,
    ""
  );
}

/** Async wariant (zostawiony dla istniejących wywołań). */
export async function getComfyUrlAsync(): Promise<string> {
  return getComfyUrl();
}

/**
 * Adres do pokazania w UI: host bez ścieżki-sekretu (Tailscale Funnel).
 * `https://legion.x.ts.net/abc123` → `https://legion.x.ts.net/…`
 */
export function maskComfyUrl(url: string): string {
  try {
    const u = new URL(url);
    const hasPath = u.pathname.replace(/\/+$/, "").length > 0;
    return `${u.origin}${hasPath ? "/…" : ""}`;
  } catch {
    return url;
  }
}

/** true gdy COMFYUI_URL to tunel / zdalny host (nie localhost / 127.0.0.1). */
export function isRemoteComfyUrl(url: string = getComfyUrl()): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host !== "localhost" && host !== "127.0.0.1" && host !== "::1";
  } catch {
    return !/localhost|127\.0\.0\.1/i.test(url);
  }
}

export function getModelsDir(): string | null {
  return trimOrUndefined(process.env.COMFYUI_MODELS_DIR) ?? null;
}

export function getOutputDir(): string | null {
  return trimOrUndefined(process.env.COMFYUI_OUTPUT_DIR) ?? null;
}

export function getStudioPassword(): string | null {
  return trimOrUndefined(process.env.STUDIO_PASSWORD) ?? null;
}

/**
 * true = eksperymentalny tryb „Legion worker SoT” (panel GET bez advance).
 * **Domyślnie wyłączone** — nie ustawiaj `PIPELINE_LEGION_WORKER=1` w produkcji
 * bez świadomego protokołu (register nie ma osobnego auth poza STUDIO_PASSWORD).
 * Niezależny skrypt `aigen-queue-worker.py` na Legionie (jeśli jest) to osobna
 * ścieżka — nie wymaga tej flagi.
 */
export function isPipelineLegionWorker(): boolean {
  const v = trimOrUndefined(process.env.PIPELINE_LEGION_WORKER)?.toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

/** Domyślny silnik w UI Obraz: FLUX 3. Override: STUDIO_DEFAULT_IMAGE_MODEL=flux3|moss|flux2 */
export function getDefaultImageModel(): string {
  const raw = trimOrUndefined(process.env.STUDIO_DEFAULT_IMAGE_MODEL);
  return raw ? resolveImageEngine(raw) : DEFAULT_IMAGE_ENGINE;
}

function buildPublicConfig(comfyUrl: string): StudioPublicConfig {
  const modelsDir = getModelsDir();
  const outputDir = getOutputDir();
  return {
    comfyUrl,
    comfyRemote: isRemoteComfyUrl(comfyUrl),
    modelsDirConfigured: Boolean(modelsDir),
    outputDirConfigured: Boolean(outputDir),
    modelsDir,
    outputDir,
    passwordRequired: Boolean(getStudioPassword()),
    minimaxApiKeyConfigured: Boolean(
      trimOrUndefined(process.env.MINIMAX_API_KEY)
    ),
    defaultImageModel: getDefaultImageModel(),
  };
}

/** Publiczna konfiguracja panelu (bez sekretów). */
export function getStudioPublicConfig(): StudioPublicConfig {
  return buildPublicConfig(getComfyUrl());
}

export async function getStudioPublicConfigAsync(): Promise<StudioPublicConfig> {
  return buildPublicConfig(await getComfyUrlAsync());
}
