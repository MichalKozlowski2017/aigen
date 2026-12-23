/**
 * Style do zaznaczenia w panelu Obraz. Angielski opis trafia na początek prompta
 * już po tłumaczeniu, a przed upsamplerem FLUX 3, który wplata go w scenę.
 * Określenia z prompta, które przeczą stylowi (np. „cinematic” przy fotorealizmie),
 * są usuwane: inaczej wygrywają ze stylem. Wynik widać w podglądzie „Prompt (EN)”.
 * Opisy mówią, jak wygląda zdjęcie, a nie co na nim jest, żeby nie dodawać
 * do krajobrazu ludzi ani przedmiotów.
 */

export const PROMPT_STYLE_IDS = [
  "photoreal",
  "natural-skin",
  "natural-light",
  "shallow-dof",
  "phone",
  "film",
  "cinematic",
] as const;

export type PromptStyleId = (typeof PROMPT_STYLE_IDS)[number];

type PromptStyle = {
  id: PromptStyleId;
  label: string;
  blurb: string;
  /** Dopisek do prompta (EN). */
  text: string;
  /** Określenia usuwane z prompta, bo przeczą stylowi. */
  strips?: RegExp;
  /** Style, które przeczą temu: zaznaczenie jednego odznacza drugi. */
  excludes?: readonly PromptStyleId[];
};

/** Słowa, które ciągną obraz w stronę reklamy albo renderu. */
const GLOSSY =
  /\b(?:cinematic|editorial|(?:hyper|ultra|highly)[\s-]?(?:detailed|realistic)|photo[\s-]?realistic|award[\s-]winning|masterpiece|flawless|(?:8|4)k(?: resolution)?)\b/gi;
/** Sprzęt i optyka, których telefon nie ma. */
const PRO_CAMERA =
  /\b(?:(?:photo )?(?:shot|captured|photographed|taken) (?:on|with) (?:an? )?)?(?:(?:sony|canon|nikon|fujifilm|leica|hasselblad)(?: (?:alpha|eos|[a-z]*\d[\w-]*|[ivx]+|mark))*|\d{2,3} ?mm(?: lens)?|f\/\d(?:\.\d)?|shallow depth of field|bokeh|film grain|cinematic|editorial)(?: camera)?(?![\w])/gi;

export const PROMPT_STYLES: readonly PromptStyle[] = [
  {
    id: "photoreal",
    label: "Fotorealizm",
    blurb: "Jak zwykłe zdjęcie z aparatu, bez retuszu i reklamowego połysku",
    text: "unretouched candid photograph, true-to-life neutral colors, natural uneven material textures, small everyday imperfections, slight sensor noise",
    strips: GLOSSY,
  },
  {
    id: "natural-skin",
    label: "Naturalna cera",
    blurb: "Pory, nierówny koloryt, pojedyncze włosy. Do zdjęć ludzi",
    text: "skin with fine visible pores and subtly uneven tone, no beauty retouching, a few stray hairs",
  },
  {
    id: "natural-light",
    label: "Naturalne światło",
    blurb: "Miękkie światło dzienne zamiast studyjnego",
    text: "soft natural daylight, neutral white balance, gentle realistic shadows",
    excludes: ["cinematic"],
  },
  {
    id: "shallow-dof",
    label: "Rozmyte tło",
    blurb: "Jasny obiektyw 85 mm, ostry tylko główny obiekt",
    text: "85mm lens at f/1.8, shallow depth of field, main subject in sharp focus, softly blurred background",
    excludes: ["phone"],
  },
  {
    id: "phone",
    label: "Zdjęcie z telefonu",
    blurb: "Szybkie ujęcie z ręki, wszystko ostre",
    text: "casual handheld smartphone snapshot, wide lens, everything in focus, slightly imperfect framing",
    strips: PRO_CAMERA,
    excludes: ["shallow-dof", "film", "cinematic"],
  },
  {
    id: "film",
    label: "Analogowe",
    blurb: "Film 35 mm: ziarno i łagodne kolory",
    text: "shot on 35mm color negative film, visible fine film grain, soft highlight rolloff, slightly faded colors",
    excludes: ["phone"],
  },
  {
    id: "cinematic",
    label: "Filmowy klimat",
    blurb: "Kontrastowe światło i kolory jak w kadrze z filmu",
    text: "cinematic film still, dramatic directional lighting, deep shadows, rich color grading",
    excludes: ["natural-light", "phone"],
  },
];

/** Zaznacza albo odznacza styl, usuwając te, które mu przeczą. */
export function togglePromptStyle(
  current: readonly PromptStyleId[],
  id: PromptStyleId
): PromptStyleId[] {
  if (current.includes(id)) return current.filter((item) => item !== id);
  const excluded = PROMPT_STYLES.find((style) => style.id === id)?.excludes ?? [];
  return [...current.filter((item) => !excluded.includes(item)), id];
}

/** Usuwa określenia i sprząta po nich osierocone przecinki i spacje. */
function stripTerms(prompt: string, terms: RegExp): string {
  return prompt
    .replace(terms, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,.;])/g, "$1")
    .replace(/([,;])(?:\s*[,;])+/g, "$1")
    .replace(/[,;]\s*\./g, ".")
    .replace(/^[\s,.;]+|[\s,;]+$/g, "")
    .trim();
}

/** Dodaje wybrane style przed angielskim promptem (kolejność jak na liście). */
export function applyPromptStyles(
  englishPrompt: string,
  ids: readonly PromptStyleId[]
): string {
  const base = englishPrompt.trim();
  const selected = PROMPT_STYLES.filter((style) => ids.includes(style.id));
  if (!base || selected.length === 0) return base;
  // Gdy użytkownik wybrał „Filmowy klimat”, jego „cinematic” ma zostać.
  const strips = ids.includes("cinematic")
    ? []
    : selected.flatMap((style) => (style.strips ? [style.strips] : []));
  // Prompt z samych usuwanych słów zostaje bez zmian.
  const scene = strips.reduce(stripTerms, base) || base;
  return `Photographic style: ${selected.map((style) => style.text).join("; ")}. Scene: ${scene}`;
}
