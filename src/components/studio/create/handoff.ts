"use client";

import type { Recipe } from "@/lib/studio/types";
import { readJson, writeJson } from "../ui/client";
import type { MediaRef } from "./media";

/**
 * Przekazanie między stronami (galeria → obraz, obraz → wideo).
 * Trzymane w sessionStorage: dotyczy tej karty i jest jednorazowe.
 */
const KEY = "aigen.handoff";

export type Handoff =
  | {
      t: "recipe";
      recipe: Recipe;
      /** fill: tylko wpisz do formularza; same: generuj z tym samym seedem; new: z nowym */
      mode: "fill" | "same" | "new";
    }
  | { t: "start"; ref: MediaRef; url: string };

export function sendHandoff(handoff: Handoff): void {
  writeJson(KEY, handoff, "session");
}

/** Odczyt bez usuwania (bezpieczny w inicjalizacji stanu); usuń przez clearHandoff w efekcie. */
export function peekHandoff<T extends Handoff["t"]>(
  type: T,
  kind?: "image" | "video"
): Extract<Handoff, { t: T }> | null {
  const found = readJson<Handoff>(KEY, "session");
  if (!found || found.t !== type) return null;
  if (found.t === "recipe" && kind && found.recipe.kind !== kind) return null;
  return found as Extract<Handoff, { t: T }>;
}

export function clearHandoff(): void {
  writeJson(KEY, null, "session");
}

export const pageForKind = (kind: "image" | "video") =>
  kind === "video" ? "/video" : "/generate";
