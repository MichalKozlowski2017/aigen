"use client";

import { useSyncExternalStore } from "react";

const noop = () => () => {};

/** false na serwerze i przy hydracji, true w przeglądarce. */
export function useIsClient(): boolean {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false
  );
}

/** Szeroki ekran (panel obok podglądu) czy telefon (arkusz i dolny pasek). */
export function useIsDesktop(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia("(min-width: 1024px)");
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia("(min-width: 1024px)").matches,
    () => true
  );
}

export function readJson<T>(key: string, storage: "local" | "session" = "local"): T | null {
  try {
    const store = storage === "local" ? window.localStorage : window.sessionStorage;
    const raw = store.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeJson(
  key: string,
  value: unknown,
  storage: "local" | "session" = "local"
): void {
  try {
    const store = storage === "local" ? window.localStorage : window.sessionStorage;
    if (value == null) store.removeItem(key);
    else store.setItem(key, JSON.stringify(value));
  } catch {
    /* tryb prywatny albo brak miejsca */
  }
}
