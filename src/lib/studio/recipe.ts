import { fetchComfyViewBytes } from "./comfy-client";
import type { ComfyMediaRef } from "./comfy-media";
import { PROMPT_STYLE_IDS, splitPromptStyles, type PromptStyleId } from "./prompt-styles";
import type { Recipe } from "./types";

/**
 * „Przepis” zadania: to, co było w formularzu, razem z wylosowanym seedem.
 * Trafia do extra_pnginfo.aigen, więc ComfyUI trzyma go w kolejce i /history
 * oraz zapisuje w metadanych PNG i MP4. Dzięki temu przeżywa restart.
 */
const MARKER = '"aigenRecipe"';
/** Starsze pliki: sam graf ComfyUI zapisany w metadanych. */
const WORKFLOW_START = /\{"[\w:]+": ?\{"(?:inputs|class_type)"/;
const HEAD_BYTES = 128 * 1024;
/** Przepis długiego filmu ze 120 ujęciami ma do ok. 100 KB, a leży na samym końcu pliku. */
const TAIL_BYTES = 512 * 1024;

type RecipeSource = {
  kind: "image" | "video";
  prompt: string;
  negativePrompt?: string;
  scenes?: string[];
  model?: string;
  videoEngine?: string;
  width?: number;
  height?: number;
  seed?: number;
  batch?: number;
  steps?: number;
  cfg?: number;
  upsample?: boolean;
  styles?: PromptStyleId[];
  durationSec?: number;
  fps?: number;
  orientation?: string;
  startImage?: string;
};

export function buildRecipe(body: RecipeSource, engine: string): Recipe {
  return {
    aigenRecipe: 1,
    kind: body.kind,
    engine,
    prompt: body.prompt,
    negativePrompt: body.negativePrompt || undefined,
    width: body.width,
    height: body.height,
    seed: body.seed,
    batch: body.batch,
    steps: body.steps,
    cfg: body.cfg,
    upsample: body.upsample,
    styles: body.styles ?? [],
    ...(body.kind === "video"
      ? {
          durationSec: body.durationSec,
          fps: body.fps,
          orientation: body.orientation,
          startImage: body.startImage,
          ...(body.scenes?.length ? { scenes: body.scenes } : {}),
        }
      : {}),
  };
}

export function parseRecipe(raw: unknown): Recipe | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<Recipe>;
  if (r.aigenRecipe !== 1 || typeof r.prompt !== "string") return null;
  if (r.kind !== "image" && r.kind !== "video") return null;
  const styles = Array.isArray(r.styles)
    ? r.styles.filter((s) => (PROMPT_STYLE_IDS as readonly unknown[]).includes(s))
    : [];
  const scenes = Array.isArray(r.scenes)
    ? r.scenes.filter((s) => typeof s === "string")
    : undefined;
  const film = Array.isArray(r.film?.shots) && r.film.shots.length > 0 ? r.film : undefined;
  return { ...(r as Recipe), styles, scenes, film };
}

/** Wycina pełny obiekt JSON zaczynający się w `start` (nawiasy w napisach nie liczą się). */
function sliceJson(text: string, start: number): unknown {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i += 1;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

type Node = { class_type?: string; inputs?: Record<string, unknown> };

/** Odtwarza tyle, ile się da, z grafu (obrazy sprzed wprowadzenia przepisu). */
function recipeFromWorkflow(graph: unknown): Recipe | null {
  if (!graph || typeof graph !== "object") return null;
  const nodes = Object.values(graph as Record<string, Node>);
  const input = (cls: string, key: string): unknown =>
    nodes.find((n) => n?.class_type === cls && n.inputs?.[key] !== undefined)
      ?.inputs?.[key];
  const num = (v: unknown) => (typeof v === "number" ? v : undefined);
  const prefix = String(
    nodes.find((n) => typeof n?.inputs?.filename_prefix === "string")?.inputs
      ?.filename_prefix ?? ""
  );
  const engine = /flux3/.test(prefix)
    ? "flux3"
    : /moss/.test(prefix)
      ? "moss"
      : /flux/.test(prefix)
        ? "flux2"
        : null;
  if (!engine) return null;
  const prompt =
    input("ComfySwitchNode", "on_false") ??
    nodes
      .filter((n) => /^CLIPTextEncode/.test(n?.class_type ?? ""))
      .map((n) => n.inputs?.text)
      .find((t) => typeof t === "string" && t.trim());
  if (typeof prompt !== "string") return null;
  const upsample = input("ComfySwitchNode", "switch");
  return {
    aigenRecipe: 1,
    kind: "image",
    engine,
    ...splitPromptStyles(prompt),
    width: num(input("EmptyFlux2LatentImage", "width")),
    height: num(input("EmptyFlux2LatentImage", "height")),
    seed: num(input("KSampler", "seed")) ?? num(input("RandomNoise", "noise_seed")),
    steps: num(input("KSampler", "steps")),
    upsample: typeof upsample === "boolean" ? upsample : undefined,
    partial: true,
  };
}

export function recipeFromBytes(text: string): Recipe | null {
  const marker = text.indexOf(MARKER);
  if (marker >= 0) {
    const found = parseRecipe(sliceJson(text, text.lastIndexOf("{", marker)));
    if (found) return found;
  }
  const start = text.search(WORKFLOW_START);
  return start >= 0 ? recipeFromWorkflow(sliceJson(text, start)) : null;
}

/** Czyta przepis z metadanych pliku: PNG ma je na początku, MP4 na początku albo na końcu. */
export async function readRecipeFromFile(ref: ComfyMediaRef): Promise<Recipe | null> {
  const head = await fetchComfyViewBytes(ref, `bytes=0-${HEAD_BYTES - 1}`);
  const found = head ? recipeFromBytes(head) : null;
  if (found || !/\.(mp4|webm|mov)$/i.test(ref.filename)) return found;
  const tail = await fetchComfyViewBytes(ref, `bytes=-${TAIL_BYTES}`);
  return tail ? recipeFromBytes(tail) : null;
}
