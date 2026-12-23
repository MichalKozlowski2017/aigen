"use client";

import { useEffect, useState } from "react";
import type { PromptStyleId } from "@/lib/studio/prompt-styles";

type Preview = {
  /** Dla jakiego wejścia powstał podgląd. */
  key: string;
  prompt: string;
  negative: string;
  warnings: string[];
};

/**
 * Pokazuje, jaki opis dostanie model: po dopisaniu stylów i tłumaczeniu.
 * Liczy serwer, z opóźnieniem po ostatniej zmianie.
 */
export function usePromptPreview(input: {
  prompt: string;
  negativePrompt: string;
  kind: "image" | "video";
  engine: string;
  upsample: boolean;
  styles: PromptStyleId[];
}) {
  const { prompt, negativePrompt, kind, engine, upsample, styles } = input;
  const stylesKey = styles.join(",");
  const key = JSON.stringify([prompt.trim(), negativePrompt, kind, engine, upsample, stylesKey]);
  const [preview, setPreview] = useState<Preview | null>(null);

  useEffect(() => {
    if (!prompt.trim()) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch("/api/prompt-boost", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt,
            negativePrompt,
            kind,
            engine,
            upsample,
            styles: stylesKey ? stylesKey.split(",") : [],
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          modelPrompt?: string;
          modelNegative?: string;
          warnings?: string[];
        };
        if (cancelled) return;
        setPreview(
          data.ok
            ? {
                key,
                prompt: String(data.modelPrompt ?? ""),
                negative: String(data.modelNegative ?? ""),
                warnings: Array.isArray(data.warnings) ? data.warnings : [],
              }
            : { key, prompt: prompt.trim(), negative: "", warnings: [] }
        );
      } catch {
        // Podgląd jest dodatkiem: brak sieci nie blokuje generowania.
        if (!cancelled) setPreview({ key, prompt: prompt.trim(), negative: "", warnings: [] });
      }
    }, 900);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [key, prompt, negativePrompt, kind, engine, upsample, stylesKey]);

  const fresh = preview && preview.key === key ? preview : null;
  return {
    text: prompt.trim() ? (fresh?.prompt ?? preview?.prompt ?? "") : "",
    negative: prompt.trim() ? (fresh?.negative ?? "") : "",
    warnings: fresh?.warnings ?? [],
    busy: Boolean(prompt.trim()) && !fresh,
  };
}
