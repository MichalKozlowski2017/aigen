import { SHOT_LIMITS, clampShotSec, fillCharacters, parseCharacters, splitScript } from "@/lib/studio/shot-film";
import type { Recipe } from "@/lib/studio/types";
import type { VideoOrientationResolved } from "@/lib/studio/workflow-builder";
import { readJson, writeJson } from "../ui/client";
import type { MediaRef } from "./media";
import { startFromName, type StartImage } from "./start-file";

export type Shot = {
  id: string;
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
  shots: Shot[];
  takes: Take[];
  /** Trwające sklejanie. */
  film: { pipelineId: string; startedAt: number } | null;
  result: MediaRef | null;
};

const KEY = "aigen.shots";
const PREVIOUS_KEY = "aigen.shots.previous";

export const newShot = (text = "", durationSec: number = SHOT_LIMITS.defaultSec): Shot => ({
  id: crypto.randomUUID().slice(0, 8),
  text,
  durationSec: clampShotSec(durationSec),
  start: null,
  pick: null,
});

export const emptyProject = (): ShotProject => ({
  look: "",
  characters: "",
  orientation: "landscape",
  versions: SHOT_LIMITS.defaultVersions,
  music: "",
  bpm: 100,
  sound: true,
  shots: [newShot()],
  takes: [],
  film: null,
  result: null,
});

function read(key: string): ShotProject | null {
  const stored = readJson<Partial<ShotProject>>(key);
  if (!stored || !Array.isArray(stored.shots) || stored.shots.length === 0) return null;
  return { ...emptyProject(), ...stored };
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
  return {
    ...emptyProject(),
    orientation: script.orientation,
    look: split?.look ?? "",
    shots: split ? split.shots.map((s) => newShot(s.text, s.durationSec)) : [newShot(script.text)],
  };
}

/** Film z galerii: opisy, muzyka i te wersje ujęć, które do niego weszły. */
export function projectFromRecipe(recipe: Recipe): ShotProject {
  const film = recipe.film!;
  const base: ShotProject = {
    ...emptyProject(),
    look: film.look,
    characters: film.characters,
    orientation: (recipe.height ?? 0) > (recipe.width ?? 0) ? "portrait" : "landscape",
    versions: Math.min(SHOT_LIMITS.maxVersions, Math.max(1, film.versions || 1)),
    music: film.music?.prompt ?? "",
    bpm: film.music?.bpm ?? 100,
    sound: film.sound,
    shots: film.shots.map((s) => ({ ...newShot(s.text, s.durationSec), start: startFromName(s.startImage) })),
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
  return base;
}

/** Opis ujęcia z wstawionymi postaciami. */
export const shotText = (project: ShotProject, shot: Shot): string =>
  fillCharacters(shot.text.trim(), parseCharacters(project.characters));

/** Wszystko, od czego zależy obraz ujęcia. */
export const takeKey = (project: ShotProject, shot: Shot): string =>
  JSON.stringify([project.look.trim(), shotText(project, shot), shot.durationSec, shot.start?.name ?? "", project.orientation]);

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
