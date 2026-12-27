import { PROMPT_MAX } from "@/lib/studio/defaults";
import { SHOT_LIMITS, clampShotSec, fillCharacters, parseCharacters, splitScript } from "@/lib/studio/shot-film";
import type { Scenario } from "@/lib/studio/scenario";
import type { Recipe } from "@/lib/studio/types";
import type { VideoOrientationResolved } from "@/lib/studio/workflow-builder";
import { readJson, writeJson } from "../ui/client";
import type { MediaRef } from "./media";
import { startFromName, type StartImage } from "./start-file";

export type Scene = {
  id: string;
  title: string;
  /** Miejsce i światło: trafia do opisu każdego ujęcia tej sceny. */
  look: string;
};

export type Shot = {
  id: string;
  sceneId: string;
  text: string;
  durationSec: number;
  start: StartImage | null;
  /** promptId wersji, która wejdzie do filmu. */
  pick: string | null;
};

export type Take = {
  promptId: string;
  shotId: string;
  /** Z czego powstała (takeKey): inny niż teraz znaczy, że ujęcie zmieniono później. */
  key: string;
  /** Kiedy kliknięto „Policz”: wspólne dla zadań z jednego zlecenia. */
  batch: number;
  durationSec: number;
  orientation: VideoOrientationResolved;
  status: "pending" | "done" | "failed";
  file: MediaRef | null;
  error: string | null;
};

export type ShotProject = {
  look: string;
  characters: string;
  orientation: VideoOrientationResolved;
  versions: number;
  music: string;
  bpm: number;
  sound: boolean;
  /** Zawsze co najmniej jedna, a każda ma co najmniej jedno ujęcie. */
  scenes: Scene[];
  /** W kolejności filmu: ujęcia jednej sceny leżą obok siebie. */
  shots: Shot[];
  takes: Take[];
  /** Trwające sklejanie. */
  film: { pipelineId: string; startedAt: number } | null;
  result: MediaRef | null;
};

const KEY = "aigen.shots";
const PREVIOUS_KEY = "aigen.shots.previous";

/** Tyle samo przyjmuje API. */
export const LOOK_MAX = 2000;
export const CHARACTERS_MAX = 8000;
export const MUSIC_MAX = 1000;
export const SCENE_TITLE_MAX = 120;

const newId = () => crypto.randomUUID().slice(0, 8);

export const newScene = (title = "", look = ""): Scene => ({ id: newId(), title, look });

export const newShot = (sceneId: string, text = "", durationSec: number = SHOT_LIMITS.defaultSec): Shot => ({
  id: newId(),
  sceneId,
  text,
  durationSec: clampShotSec(durationSec),
  start: null,
  pick: null,
});

const blank = (scene: Scene): ShotProject => ({
  look: "",
  characters: "",
  orientation: "landscape",
  versions: SHOT_LIMITS.defaultVersions,
  music: "",
  bpm: 100,
  sound: true,
  scenes: [scene],
  shots: [newShot(scene.id)],
  takes: [],
  film: null,
  result: null,
});

export const emptyProject = (): ShotProject => blank(newScene());

/** Układa ujęcia według scen i usuwa sceny, w których nic nie zostało. */
export function arrange(project: ShotProject): ShotProject {
  const shots = project.scenes.flatMap((scene) => project.shots.filter((s) => s.sceneId === scene.id));
  return { ...project, shots, scenes: project.scenes.filter((scene) => shots.some((s) => s.sceneId === scene.id)) };
}

function read(key: string): ShotProject | null {
  const stored = readJson<Partial<ShotProject>>(key);
  if (!stored || !Array.isArray(stored.shots) || stored.shots.length === 0) return null;
  const base = emptyProject();
  const project = { ...base, ...stored };
  // Projekty sprzed podziału na sceny.
  const known = new Set(project.scenes.map((s) => s.id));
  return arrange({
    ...project,
    shots: project.shots.map((s) => (known.has(s.sceneId) ? s : { ...s, sceneId: project.scenes[0]!.id })),
    takes: project.takes.map((t) => (t.key.startsWith("[") ? { ...t, key: hash(t.key) } : t)),
  });
}

export const loadProject = (): ShotProject => read(KEY) ?? emptyProject();
export const loadPrevious = (): ShotProject | null => read(PREVIOUS_KEY);
export const saveProject = (project: ShotProject): void => writeJson(KEY, project);

const isEmpty = (p: ShotProject) => p.takes.length === 0 && !p.look.trim() && p.shots.every((s) => !s.text.trim());

/** Podmienia projekt, a dotychczasowy odkłada, żeby dało się do niego wrócić. */
export function replaceProject(next: ShotProject): void {
  const current = read(KEY);
  if (current && !isEmpty(current)) writeJson(PREVIOUS_KEY, current);
  saveProject(next);
}

export function projectFromScript(script: {
  text: string;
  durationSec: number;
  orientation: VideoOrientationResolved;
}): ShotProject {
  const split = splitScript(script.text, script.durationSec);
  const scene = newScene();
  return {
    ...blank(scene),
    orientation: script.orientation,
    look: split?.look ?? "",
    shots: split
      ? split.shots.map((s) => newShot(scene.id, s.text, s.durationSec))
      : [newShot(scene.id, script.text)],
  };
}

/** Nowy film z całego scenariusza. Ustawienia zostają, a opisy wspólne tylko, gdy film był dopiero zaczęty. */
export function projectFromScenario(scenario: Scenario, old: ShotProject): ShotProject {
  const fresh = old.takes.length === 0;
  const scenes = scenario.scenes.map((s) => newScene(s.title.slice(0, SCENE_TITLE_MAX), s.look.slice(0, LOOK_MAX)));
  return {
    ...emptyProject(),
    orientation: old.orientation,
    versions: old.versions,
    sound: old.sound,
    bpm: old.bpm,
    look: (scenario.look || (fresh ? old.look : "")).slice(0, LOOK_MAX),
    characters: (scenario.characters || (fresh ? old.characters : "")).slice(0, CHARACTERS_MAX),
    music: (scenario.music || (fresh ? old.music : "")).slice(0, MUSIC_MAX),
    scenes,
    shots: scenario.scenes.flatMap((s, i) =>
      s.shots.map((shot) => newShot(scenes[i]!.id, shot.text.slice(0, PROMPT_MAX), shot.durationSec))
    ),
  };
}

/** Film z galerii: opisy, muzyka i te wersje ujęć, które do niego weszły. */
export function projectFromRecipe(recipe: Recipe): ShotProject {
  const film = recipe.film!;
  const scenes = film.scenes?.length ? film.scenes.map((s) => newScene(s.title, s.look)) : [newScene()];
  const base: ShotProject = {
    ...emptyProject(),
    look: film.look,
    characters: film.characters,
    orientation: (recipe.height ?? 0) > (recipe.width ?? 0) ? "portrait" : "landscape",
    versions: Math.min(SHOT_LIMITS.maxVersions, Math.max(1, film.versions || 1)),
    music: film.music?.prompt ?? "",
    bpm: film.music?.bpm ?? 100,
    sound: film.sound,
    scenes,
    shots: film.shots.map((s) => ({
      ...newShot((scenes[s.scene ?? 0] ?? scenes[0]!).id, s.text, s.durationSec),
      start: startFromName(s.startImage),
    })),
  };
  base.takes = film.shots.flatMap((s, i): Take[] => {
    if (!s.take) return [];
    const shot = base.shots[i]!;
    shot.pick = `${s.take.subfolder}/${s.take.filename}`;
    return [
      {
        promptId: shot.pick,
        shotId: shot.id,
        key: takeKey(base, shot),
        batch: 0,
        durationSec: shot.durationSec,
        orientation: base.orientation,
        status: "done",
        file: s.take,
        error: null,
      },
    ];
  });
  return arrange(base);
}

/** Opis ujęcia z wstawionymi postaciami. */
export const shotText = (project: ShotProject, shot: Shot): string =>
  fillCharacters(shot.text.trim(), parseCharacters(project.characters));

export const sceneOf = (project: ShotProject, shot: Shot): Scene =>
  project.scenes.find((s) => s.id === shot.sceneId) ?? project.scenes[0]!;

/** Skrót cyrb53: pełne opisy 240 klipów nie zmieściłyby się w pamięci przeglądarki. */
function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Wszystko, od czego zależy obraz ujęcia. Pusty opis sceny nie zmienia skrótu, więc starsze klipy zostają aktualne. */
export function takeKey(project: ShotProject, shot: Shot): string {
  const scene = sceneOf(project, shot).look.trim();
  return hash(
    JSON.stringify([
      project.look.trim(),
      shotText(project, shot),
      shot.durationSec,
      shot.start?.name ?? "",
      project.orientation,
      ...(scene ? [scene] : []),
    ])
  );
}

export const takesOf = (project: ShotProject, shot: Shot): Take[] =>
  project.takes.filter((t) => t.shotId === shot.id);

/** Ujęcia bez gotowej ani liczonej wersji z obecnego opisu. */
export const shotsToCompute = (project: ShotProject): Shot[] =>
  project.shots.filter((shot) => {
    const key = takeKey(project, shot);
    return !takesOf(project, shot).some((t) => t.key === key && t.status !== "failed");
  });

export const pickedTake = (project: ShotProject, shot: Shot): Take | null =>
  takesOf(project, shot).find((t) => t.promptId === shot.pick && t.status === "done") ?? null;
