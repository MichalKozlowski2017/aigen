"use client";

import { readJson, writeJson } from "./ui/client";

/**
 * Znacznik trwającego zadania. Strona tworzenia zapisuje go przy starcie,
 * a nagłówek pokazuje na pozostałych stronach, że laptop jeszcze liczy.
 */
const KEY = "aigen.activeJob";
const EVENT = "aigen:job";
const MAX_AGE_MS = 90 * 60 * 1000;

export type JobMarker = {
  kind: "image" | "video";
  promptId: string;
  startedAt: number;
  /** Początek nieznany: startedAt to chwila, w której ta przeglądarka dołączyła. */
  guessed?: boolean;
};

let cachedRaw: string | null = null;
let cached: JobMarker | null = null;

export function readJobMarker(): JobMarker | null {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  const parsed = raw ? readJson<JobMarker>(KEY) : null;
  cached =
    parsed && parsed.promptId && Date.now() - parsed.startedAt < MAX_AGE_MS ? parsed : null;
  return cached;
}

export function writeJobMarker(marker: JobMarker | null): void {
  writeJson(KEY, marker);
  window.dispatchEvent(new Event(EVENT));
}

export function clearJobMarker(promptId?: string | null): void {
  const current = readJobMarker();
  if (!current) return;
  if (promptId && current.promptId !== promptId) return;
  writeJobMarker(null);
}

export function subscribeJobMarker(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}
