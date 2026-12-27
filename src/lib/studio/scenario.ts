import { CUT, SHOT_LIMITS, clampShotSec, splitScript } from "./shot-film";

export type Scenario = {
  look: string;
  characters: string;
  music: string;
  scenes: Array<{ title: string; look: string; shots: Array<{ text: string; durationSec: number }> }>;
  /** Ujęcia ponad limit, które się nie zmieściły. */
  dropped: number;
  /** Ujęcia z zapisanym czasem dłuższym, niż model policzy jednym przejściem. */
  shortened: number;
};

/** Tyle ujęć trafia do jednej części, gdy scenariusz nie ma własnych scen. */
const PART_SHOTS = 10;
const PART_FROM = 12;

type DraftShot = { text: string; seconds: number | null };
type DraftScene = { title: string; look: string; named: boolean; shots: DraftShot[] };

const SEP = "\\s*[.:)\\-–—]*\\s*";
const SCENE = new RegExp(
  `^(?:scena|scene|rozdział|chapter|część|part|akt|act|sekwencja)\\s+(?:nr\\s*)?(?:\\d+|[IVXLCivxlc]+(?=\\s*(?:[.:)\\-–—]|$)))${SEP}(.*)$`,
  "iu"
);
const PLACE = /^(int|ext|wn|pl|wnętrze|plener|interior|exterior)(?:\.|\s*[:/–—-])\s*(\S.*)$/iu;
const SHOT = new RegExp(`^(?:ujęcie|ujecie|shot|kadr)\\s+(?:nr\\s*)?\\d+(?![\\p{L}\\d])${SEP}(.*)$`, "iu");
const ITEM = /^(?:[-*•]|\d{1,3}[.)])\s+(\S.*)$/u;
const LOOK = /^(?:wygląd|styl|look|style)(?:\s+(?:całego\s+)?filmu)?\s*:\s*(.*)$/iu;
const SET = /^(?:miejsce(?:\s+i\s+światło)?|sceneria|światło|setting|location)\s*:\s*(.*)$/iu;
const MUSIC = /^(?:muzyka|music)(?:\s+(?:całego\s+)?filmu)?\s*:\s*(.*)$/iu;
const CAST = /^(?:postacie|postaci|bohaterowie|characters)\s*:?\s*(.*)$/iu;
const PERSON = /^@?([\p{L}\p{N}_-]+(?:\s+[\p{L}\p{N}_-]+){0,2})\s*[:=]\s*(\S.*)$/u;
const TAGGED = /^@[\p{L}\p{N}_-]+\s*[:=]\s*\S/u;

const UNIT = "(?:s|sek|sec|sekund[aęy]?|seconds?)\\.?";
/** Czas zapisany w nawiasie, np. „(6 s)”, albo na samym początku opisu: „6 s: …”. */
const TIME = new RegExp(
  `[(\\[]\\s*(?:(\\d{1,3})\\s*[-–—]\\s*)?(\\d{1,3})(?:[.,]\\d+)?\\s*${UNIT}\\s*[)\\]]${SEP}|^(\\d{1,3})\\s*${UNIT}(?![\\p{L}\\d])${SEP}`,
  "iu"
);

/** Miejsce na osi czasu: „(0:06–0:14)” albo „0:06–0:14” na początku. */
const CLOCK = new RegExp(
  `(?:^|[(\\[])\\s*(\\d{1,2}):(\\d{2})\\s*[-–—]\\s*(\\d{1,2}):(\\d{2})\\s*[)\\]]?${SEP}`,
  "u"
);

function takeTime(source: string): DraftShot {
  let text = source;
  const clock = CLOCK.exec(text);
  if (clock) {
    const [from, to] = [Number(clock[1]) * 60 + Number(clock[2]), Number(clock[3]) * 60 + Number(clock[4])];
    text = `${text.slice(0, clock.index)} ${text.slice(clock.index + clock[0].length)}`.trim();
    if (to > from) return { text, seconds: to - from };
  }
  const m = TIME.exec(text);
  if (!m) return { text: text.trim(), seconds: null };
  const to = Number(m[2] ?? m[3]);
  // „(4–10 s)” to miejsce na osi czasu, a nie długość.
  const seconds = m[1] && Number(m[1]) < to ? to - Number(m[1]) : to;
  const rest = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`;
  return { text: rest.replace(/[ \t]+/g, " ").trim(), seconds };
}

/** Kwestia musi się zmieścić w ujęciu: spokojna mowa to ok. 2,2 słowa na sekundę. */
function guessSec(text: string): number {
  const spoken = [...text.matchAll(/["“„«]([^"”“»]+)["”»]/g)].map((m) => m[1]!).join(" ");
  const words = spoken.split(/\s+/).filter(Boolean).length;
  return clampShotSec(Math.max(SHOT_LIMITS.defaultSec, words ? Math.ceil(words / 2.2 + 1) : 0));
}

const join = (a: string, b: string) => (a && b ? `${/[.!?,;:"”]$/.test(a) ? a : `${a}.`} ${b}` : a || b);
const plain = (line: string) =>
  line
    .replace(/^\s*>\s?/, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .trim();
/** Nagłówki scenopisu są pisane wersalikami, a model czyta je wtedy litera po literze. */
const calm = (text: string) => (text === text.toUpperCase() ? text.toLowerCase() : text);

/**
 * Czyta cały scenariusz: nagłówki scen („Scena 1: las”, „# Las”, „WN. KUCHNIA - NOC”), ujęcia
 * („Ujęcie 3 (6 s): …”, punkty, numery albo akapity) i pola wspólne (Wygląd, Postacie, Muzyka).
 */
export function parseScenario(source: string): Scenario | null {
  const lines = source.replace(/\r\n?/g, "\n").split("\n").map(plain);
  if (!lines.some(Boolean)) return null;

  const scenes: DraftScene[] = [];
  const people: string[] = [];
  const intro: string[] = [];
  let look = "";
  let music = "";
  let shot: DraftShot | null = null;
  /** Po „Ujęcie N” pusta linia nie zaczyna nowego ujęcia, bo zrobi to następny nagłówek. */
  let explicit = false;
  let gap = true;
  let inCast = false;
  /** Pole, którego treść zaczyna się w następnej linii. */
  let sink: ((text: string) => void) | null = null;

  const structured = lines.some((l) => SCENE.test(l) || SHOT.test(l.replace(/^[-*•]\s+/, "")) || /^#+\s/.test(l) || PLACE.test(l));
  const scene = (): DraftScene => {
    if (!scenes.length) scenes.push({ title: "", look: "", named: false, shots: [] });
    return scenes.at(-1)!;
  };
  const openScene = (title: string, setting = "", named = true) => {
    const last = scenes.at(-1);
    // „Scena 1”, a pod nią „WN. KUCHNIA” to jedna scena.
    if (setting && last && last.shots.length === 0 && !last.look) {
      last.title ||= title;
      last.look = setting;
    } else scenes.push({ title, look: setting, named, shots: [] });
    shot = null;
    explicit = false;
    sink = null;
    inCast = false;
  };
  const openShot = (text: string) => {
    shot = { text, seconds: null };
    scene().shots.push(shot);
    sink = null;
    inCast = false;
  };
  const field = (value: string, set: (text: string) => void) => {
    inCast = false;
    if (value) set(value);
    else sink = set;
  };

  for (const raw of lines) {
    if (!raw) {
      gap = true;
      continue;
    }
    const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(raw);
    const line = heading ? heading[1]! : raw;
    const afterGap = gap;
    gap = false;
    // „- Ujęcie 4: …” to nagłówek, a nie punkt.
    const bare = line.replace(/^[-*•]\s+/, "");
    let m: RegExpExecArray | null;

    if ((m = SHOT.exec(bare))) {
      openShot(m[1]!);
      explicit = true;
    } else if ((m = SCENE.exec(bare))) openScene(m[1]!);
    else if ((m = PLACE.exec(line))) {
      const outside = /^(ext|pl|plener|exterior)/i.test(m[1]!);
      openScene(calm(m[2]!), `${outside ? "Plener" : "Wnętrze"}: ${calm(m[2]!)}`);
    } else if ((m = CAST.exec(line)) && (heading || !m[1] || /^\S+\s*:/.test(line))) {
      inCast = true;
      sink = null;
      if (m[1]) people.push(m[1]);
    } else if ((m = LOOK.exec(line))) {
      const last = scenes.at(-1);
      if (last && (last.named || last.shots.length > 0)) field(m[1]!, (t) => (last.look = join(last.look, t)));
      else field(m[1]!, (t) => (look = join(look, t)));
    } else if ((m = SET.exec(line)) && (!shot || !explicit)) {
      const last = scenes.at(-1);
      if (last) field(m[1]!, (t) => (last.look = join(last.look, t)));
      else field(m[1]!, (t) => (look = join(look, t)));
    } else if (!music && (m = MUSIC.exec(line))) field(m[1]!, (t) => (music = t));
    else if (heading) openScene(line, "", false);
    else {
      const item = ITEM.exec(line);
      const person = PERSON.exec(item?.[1] ?? line);
      if (person && (inCast || (!shot && TAGGED.test(line)))) {
        people.push(`${person[1]!.trim().replace(/\s+/g, "_")}: ${person[2]!}`);
        continue;
      }
      inCast = false;
      const waiting = sink as ((text: string) => void) | null;
      if (waiting) {
        waiting(line);
        sink = null;
        continue;
      }
      const open = shot as DraftShot | null;
      if (item && !explicit) openShot(item[1]!);
      else if (open && (explicit || !afterGap)) open.text = `${open.text} ${line}`.trim();
      else if (structured && scenes.length === 0) intro.push(line);
      else openShot(line);
    }
  }

  // Tekst przed pierwszą sceną: tytuł pomijamy, resztę traktujemy jak opis całości.
  if (intro.length && !look) {
    look = intro.filter((l, i) => i > 0 || l.length > 60 || /[.!?]$/.test(l)).join(" ");
  }

  for (const s of scenes) {
    // Cały opis w nagłówku: „Scena 1: Kobieta idzie przez las. Kamera z góry.”
    if (s.named && (s.title.length > 70 || /[.!?]\s+\S/.test(s.title) || TIME.test(s.title) || !s.shots.length)) {
      if (s.title) s.shots.unshift({ text: s.title, seconds: null });
      s.title = "";
    }
    s.title = s.title.replace(/[.:]$/, "");
    s.shots = s.shots
      .flatMap((x) => x.text.replace(CUT, "$1\u0000").split("\u0000"))
      .map(takeTime)
      .filter((x) => x.text)
      .map((x) => ({ ...x, text: x.text[0]!.toUpperCase() + x.text.slice(1) }));
  }
  let filled = scenes.filter((s) => s.shots.length > 0);

  // Zwykły opis z cięciami, bez podziału na linie: pierwsze zdanie to wygląd całości.
  if (!structured && !look && lines.filter(Boolean).length === 1) {
    const cut = splitScript(lines.find(Boolean)!, SHOT_LIMITS.defaultSec);
    if (cut) {
      look = cut.look;
      filled = [{ title: "", look: "", named: false, shots: cut.shots.map((s) => takeTime(s.text)) }];
    }
  }
  // „Scena” znaczy tu jedno ujęcie, więc osobne zwijane sceny tylko by przeszkadzały.
  if (filled.length > 1 && filled.every((s) => s.shots.length === 1)) {
    const shots = filled.map((s) => ({ ...s.shots[0]!, text: join(s.look || s.title, s.shots[0]!.text) }));
    filled = [{ title: "", look: "", named: false, shots }];
  }
  if (filled.length === 1 && !filled[0]!.title && filled[0]!.shots.length > PART_FROM) {
    const { shots, look: common } = filled[0]!;
    filled = Array.from({ length: Math.ceil(shots.length / PART_SHOTS) }, (_x, i) => ({
      title: `Część ${i + 1}`,
      look: common,
      named: false,
      shots: shots.slice(i * PART_SHOTS, (i + 1) * PART_SHOTS),
    }));
  }

  const total = filled.reduce((n, s) => n + s.shots.length, 0);
  if (total === 0) return null;
  let room: number = SHOT_LIMITS.maxShots;
  let shortened = 0;
  const result = filled.flatMap((s) => {
    const kept = s.shots.slice(0, room);
    room -= kept.length;
    if (!kept.length) return [];
    shortened += kept.filter((x) => (x.seconds ?? 0) > SHOT_LIMITS.maxSec).length;
    return [
      {
        title: s.title,
        look: s.look,
        shots: kept.map((x) => ({ text: x.text, durationSec: x.seconds ? clampShotSec(x.seconds) : guessSec(x.text) })),
      },
    ];
  });
  return {
    look,
    characters: people.map((p) => (p.startsWith("@") ? p : `@${p}`)).join("\n"),
    music,
    scenes: result,
    dropped: Math.max(0, total - SHOT_LIMITS.maxShots),
    shortened,
  };
}
