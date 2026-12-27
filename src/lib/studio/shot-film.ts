/**
 * Film z osobnych ujęć: każde ujęcie to zwykłe zadanie LTX-2.5, a gotowe klipy skleja worker
 * na Legionie ostrymi cięciami i podkłada pod nie muzykę.
 * W jednym długim przejściu model gubi pozy i twarze (test: output/2026-12-24-wady-wideo).
 */
export const SHOT_LIMITS = {
  minSec: 3,
  maxSec: 12,
  defaultSec: 6,
  /** Film ok. 10 minut po 5–6 s na ujęcie. */
  maxShots: 120,
  /** Tyle zadań w jednym zleceniu: przyjęcie jednego przez tunel trwa ok. sekundy. */
  batch: 10,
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
export const CUT = /(^|[.!?"”)\n])\s*(?:a\s+)?(?:(?:hard|sharp|quick|smash|jump|match)\s+)?cuts?\s+(?:transitions?\s+)?to\s*:?\s+/gi;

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
 * Składa opis dla modelu: wygląd filmu, miejsce sceny, ujęcie i zdanie o dźwięku. Muzyka jest wspólna
 * dla całego filmu, więc samo ujęcie dostaje ją tylko wtedy, gdy ktoś ją w nim opisał.
 */
export function shotPrompt(look: string, text: string, scene = ""): string {
  const sound = mentionsMusic(text)
    ? ""
    : /["“„]/.test(text)
      ? "The only sounds are the voices and the natural sounds of the scene."
      : "The only sounds are the natural sounds of the scene.";
  const sentence = (s: string) => (/[.!?"”]$/.test(s) ? s : `${s}.`);
  return [look, scene, text, sound].map((s) => s.trim()).filter(Boolean).map(sentence).join(" ");
}

/** Zmierzone na Legionie 2026-12-24 w 768×1152: 4 s → 43 s, 6 s → 62 s, wczytanie modelu 22 s. */
export const shotsEstimateMs = (seconds: number): number => (22 + 10.5 * seconds) * 1000;

/** Do tej długości wystarcza jeden utwór. */
const MUSIC_ONE_SEC = 180;
const MUSIC_PART_SEC = 150;
/** Na tyle sekund sąsiednie utwory na siebie nachodzą. */
export const MUSIC_CROSSFADE_SEC = 3;

/**
 * Długi film dostaje kilka utworów z tego samego opisu. Zmiana wypada na cięciu, najchętniej
 * na granicy scen, bo tam nikogo nie dziwi.
 */
export function planMusic(shots: Array<{ durationSec: number; scene?: number }>): Array<{ at: number; seconds: number }> {
  const total = shots.reduce((n, s) => n + s.durationSec, 0);
  if (total <= MUSIC_ONE_SEC) return [{ at: 0, seconds: total }];
  const cuts: Array<{ at: number; border: boolean }> = [];
  let at = 0;
  shots.forEach((s, i) => {
    if (i > 0) cuts.push({ at, border: s.scene !== shots[i - 1]!.scene });
    at += s.durationSec;
  });
  const parts = Math.ceil(total / MUSIC_PART_SEC);
  const starts = [0];
  for (let i = 1; i < parts; i += 1) {
    const target = (total * i) / parts;
    const cost = (c: { at: number; border: boolean }) => Math.abs(c.at - target) - (c.border ? 30 : 0);
    starts.push(cuts.reduce((best, c) => (cost(c) < cost(best) ? c : best)).at);
  }
  return starts.map((start, i) => ({
    at: start,
    seconds: (i + 1 < starts.length ? starts[i + 1]! + MUSIC_CROSSFADE_SEC : total) - start,
  }));
}

/** „45 s”, „9 min 20 s”. */
export function filmLength(seconds: number): string {
  const min = Math.floor(seconds / 60);
  const sec = Math.round(seconds % 60);
  return [min ? `${min} min` : "", sec || !min ? `${sec} s` : ""].filter(Boolean).join(" ");
}
