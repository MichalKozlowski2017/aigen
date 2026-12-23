"use client";

import { useSyncExternalStore } from "react";
import {
  THEME_STORAGE_KEY,
  applyStudioTheme,
  resolveStudioTheme,
  type StudioTheme,
} from "./theme";
import { Segmented } from "./ui/controls";
import { IconMoon, IconSun } from "./ui/icons";

function subscribe(onStoreChange: () => void) {
  const observer = new MutationObserver(onStoreChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => observer.disconnect();
}

function getThemeSnapshot(): StudioTheme {
  return resolveStudioTheme(document.documentElement.getAttribute("data-theme"));
}

function setAndPersist(next: StudioTheme) {
  applyStudioTheme(next);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    /* tryb prywatny: motyw działa do zamknięcia karty */
  }
}

export function ThemeToggle({ variant }: { variant: "icon" | "segmented" }) {
  const theme = useSyncExternalStore(subscribe, getThemeSnapshot, () => "light" as const);

  if (variant === "icon") {
    const next = theme === "dark" ? "light" : "dark";
    return (
      <button
        type="button"
        onClick={() => setAndPersist(next)}
        className="btn btn-quiet btn-icon text-ink-2 hover:text-ink"
        aria-label={next === "dark" ? "Włącz ciemny motyw" : "Włącz jasny motyw"}
        title={next === "dark" ? "Ciemny motyw" : "Jasny motyw"}
      >
        {theme === "dark" ? <IconSun /> : <IconMoon />}
      </button>
    );
  }

  return (
    <Segmented
      label="Motyw"
      value={theme}
      onChange={setAndPersist}
      options={[
        { id: "light", label: "Jasny" },
        { id: "dark", label: "Ciemny" },
      ]}
      className="max-w-xs"
    />
  );
}
