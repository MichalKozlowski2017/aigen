/**
 * Film z osobnych ujęć: każde ujęcie to zwykłe zadanie LTX-2.5, a gotowe klipy skleja worker
 * na Legionie ostrymi cięciami i podkłada pod nie jedną muzykę.
 * W jednym długim przejściu model gubi pozy i twarze (test: output/2026-12-24-wady-wideo).
 */
export const SHOT_LIMITS = {
  minSec: 3,
  maxSec: 12,
  defaultSec: 6,
  maxShots: 10,
  maxVersions: 3,
  defaultVersions: 2,
} as const;

export const MUSIC_TEMPOS = [
  { id: 70, label: "Wolne" },
  { id: 100, label: "Średnie" },
  { id: 135, label: "Szybkie" },
] as const;

export const clampShotSec = (value: number): number =>
  Math.min(SHOT_LIMITS.maxSec, Math.max(SHOT_LIMITS.minSec, Math.round(value) || SHOT_LIMITS.defaultSec));

const NAME = /@([\p{L}\p{N}_-]+)/gu;

/** „@kobieta: starsza pani w bordowym płaszczu”, po jednej postaci w linii. */
export function parseCharacters(text: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of text.split("\n")) {
    const m = /^\s*@?([\p{L}\p{N}_-]+)\s*[:=]\s*(.+)$/u.exec(line);
    if (m) found.set(m[1]!.toLowerCase(), m[2]!.trim().replace(/[.,;]+$/, ""));
  }
  return found;
}

/** Postacie użyte w ujęciu, których nikt nie opisał. */
export function unknownCharacters(text: string, characters: Map<string, string>): string[] {
  const names = [...text.matchAll(NAME)].map((m) => m[1]!.toLowerCase());
  return [...new Set(names)].filter((n) => !characters.has(n));
}

/**
 * Wstawia pełny opis postaci przy pierwszej wzmiance. Przy następnych zostaje samo imię,
 * bo dwa pełne opisy model czyta jak dwie osoby.
 */
export function fillCharacters(text: string, characters: Map<string, string>): string {
  const used = new Set<string>();
  return text.replace(NAME, (_all, raw: string, at: number) => {
    const name = raw.toLowerCase();
    const description = characters.get(name);
    if (!description || used.has(name)) return raw;
    used.add(name);
    const startsSentence = /(^|[.!?"”]\s+)$/.test(text.slice(0, at));
    return startsSentence ? description[0]!.toUpperCase() + description.slice(1) : description;
  });
}

/** Cięcie zapisane w scenariuszu, zawsze na początku zdania: „A hard cut transitions to…”, „Cut to:”. */
const CUT = /(^|[.!?"”)\n])\s*(?:a\s+)?(?:(?:hard|sharp|quick|smash|jump|match)\s+)?cuts?\s+(?:transitions?\s+)?to\s*:?\s+/gi;

export const countCuts = (script: string): number => [...script.matchAll(CUT)].length;

/**
 * Dzieli scenariusz jednego filmu na ujęcia. Pierwsze zdanie to zwykle wygląd całości
 * („A cinematic adventure in a snowy forest…”), więc trafia do pola wspólnego.
 */
export function splitScript(
  script: string,
  totalSec: number
): { look: string; shots: Array<{ text: string; durationSec: number }> } | null {
  const parts = script
    .replace(CUT, "$1\u0000")
    .split("\u0000")
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;
  let look = "";
  const first = /^([\s\S]+?[.!?])\s+(\S[\s\S]*)$/.exec(parts[0]!);
  if (first) {
    look = first[1]!;
    parts[0] = first[2]!;
  }
  const shots = parts.slice(0, SHOT_LIMITS.maxShots).map((s) => s[0]!.toUpperCase() + s.slice(1));
  const chars = shots.reduce((n, s) => n + s.length, 0);
  return {
    look,
    shots: shots.map((text) => ({ text, durationSec: clampShotSec((totalSec * text.length) / chars) })),
  };
}

export const mentionsMusic = (text: string): boolean =>
  /\b(music|melod|song|soundtrack|muzyk|piosenk)/i.test(text);

/**
 * Składa opis dla modelu: wygląd filmu, ujęcie i zdanie o dźwięku. Muzyka jest wspólna
 * dla całego filmu, więc samo ujęcie dostaje ją tylko wtedy, gdy ktoś ją w nim opisał.
 */
export function shotPrompt(look: string, text: string): string {
  const sound = mentionsMusic(text)
    ? ""
    : /["“„]/.test(text)
      ? "The only sounds are the voices and the natural sounds of the scene."
      : "The only sounds are the natural sounds of the scene.";
  const sentence = (s: string) => (/[.!?"”]$/.test(s) ? s : `${s}.`);
  return [look, text, sound].map((s) => s.trim()).filter(Boolean).map(sentence).join(" ");
}

/** Zmierzone na Legionie 2026-12-24 w 768×1152: 4 s → 43 s, 6 s → 62 s, wczytanie modelu 22 s. */
export const shotsEstimateMs = (seconds: number): number => (22 + 10.5 * seconds) * 1000;
