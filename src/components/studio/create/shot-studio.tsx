"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MUSIC_TEMPOS,
  SHOT_LIMITS,
  clampShotSec,
  countCuts,
  filmLength,
  mentionsMusic,
  parseCharacters,
  shotsEstimateMs,
  splitScript,
  unknownCharacters,
} from "@/lib/studio/shot-film";
import { parseScenario, type Scenario } from "@/lib/studio/scenario";
import type { GalleryItem } from "@/lib/studio/types";
import { VIDEO_ORIENTATION_OPTIONS, videoSizeForOrientation, type VideoOrientationResolved } from "@/lib/studio/workflow-builder";
import { normalizeImageForUpload } from "@/lib/studio/normalize-image-client";
import { useIsDesktop } from "../ui/client";
import { Segmented } from "../ui/controls";
import {
  IconChevronDown,
  IconClose,
  IconDownload,
  IconPlay,
  IconPlus,
  IconRepeat,
  IconSliders,
} from "../ui/icons";
import { VideoFrame } from "../ui/video-frame";
import { downloadMedia, formatDuration, mediaUrl, type MediaRef } from "./media";
import { PromptField } from "./prompt-field";
import { RunBar } from "./run-bar";
import {
  CHARACTERS_MAX,
  LOOK_MAX,
  MUSIC_MAX,
  SCENE_TITLE_MAX,
  arrange,
  emptyProject,
  loadPrevious,
  loadProject,
  newScene,
  newShot,
  pickedTake,
  projectFromScenario,
  replaceProject,
  sceneOf,
  saveProject,
  shotsToCompute,
  takeKey,
  takesOf,
  type Scene,
  type Shot,
  type ShotProject,
  type Take,
} from "./shot-project";
import { START_IMAGE_ERROR, startPreviewUrl, uploadStartImage } from "./start-file";
import { StageList } from "./stage";
import { GalleryPicker, StartImagePicker, cropInfo } from "./start-image";
import { StudioFrame } from "./studio-frame";
import { phaseLabel, remainingLabel } from "./use-job-runner";
import { useShotTakes } from "./use-shot-takes";

const SCENARIO_MAX = 60_000;

const minutes = (ms: number) =>
  ms >= 3_600_000
    ? formatDuration(ms)
    : `${String(Math.max(0.5, Math.round(ms / 30_000) / 2)).replace(".", ",")} min`;
const plural = (n: number, one: string, few: string, many: string) =>
  n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;

type ShotErrors = Record<string, { text?: string; start?: string }>;

export function ShotStudio({ modeSwitch }: { modeSwitch: React.ReactNode }) {
  const isDesktop = useIsDesktop();
  const [project, setProject] = useState<ShotProject>(loadProject);
  const [previous, setPrevious] = useState<ShotProject | null>(loadPrevious);
  const update = useCallback((change: (p: ShotProject) => ShotProject) => setProject(change), []);
  const patch = (p: Partial<ShotProject>) => update((old) => ({ ...old, ...p }));
  const patchShot = (id: string, p: Partial<Shot>) =>
    update((old) => ({ ...old, shots: old.shots.map((s) => (s.id === id ? { ...s, ...p } : s)) }));
  const patchScene = (id: string, p: Partial<Scene>) =>
    update((old) => ({ ...old, scenes: old.scenes.map((s) => (s.id === id ? { ...s, ...p } : s)) }));
  useEffect(() => saveProject(project), [project]);

  /** Wspólne dla formularza i podglądu: otwierasz scenę raz. */
  const [openScenes, setOpenScenes] = useState(() => new Set([project.scenes[0]!.id]));
  /** Scena czekająca na potwierdzenie usunięcia. */
  const [removing, setRemoving] = useState<string | null>(null);

  const [errors, setErrors] = useState<ShotErrors>({});
  const [uploading, setUploading] = useState<string | null>(null);
  const [galleryFor, setGalleryFor] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const topRef = useRef<HTMLDivElement | null>(null);

  const takes = useShotTakes(project, update);
  const { runner, takeView, current } = takes;
  const busy = runner.run !== null;

  const resultName = project.result?.filename;
  useEffect(() => {
    if (resultName) topRef.current?.scrollIntoView({ block: "start" });
  }, [resultName]);

  const target = videoSizeForOrientation("ltx", project.orientation);
  const characters = parseCharacters(project.characters);
  const missing = shotsToCompute(project);
  const picked = project.shots.map((shot) => pickedTake(project, shot));
  const canStitch = picked.every(Boolean);
  const filmSec = project.shots.reduce((n, s) => n + s.durationSec, 0);

  function check(shots: Shot[]): boolean {
    const found: ShotErrors = {};
    for (const shot of shots) {
      const unknown = unknownCharacters(shot.text, characters);
      if (!shot.text.trim()) found[shot.id] = { text: "Opisz, co widać w tym ujęciu." };
      else if (unknown.length) {
        found[shot.id] = { text: `Dodaj w polu „Postacie” opis: ${unknown.map((n) => `@${n}`).join(", ")}.` };
      }
    }
    setErrors(found);
    const first = shots.find((s) => found[s.id]);
    if (!first) return true;
    setOpen(first.sceneId, true);
    if (!isDesktop) setSheetOpen(true);
    // Na telefonie pole pojawia się dopiero z otwartym arkuszem.
    window.setTimeout(() => document.querySelector<HTMLElement>(`[data-shot="${first.id}"] textarea`)?.focus(), 50);
    return false;
  }

  function compute(shots: Shot[], versions: number) {
    if (uploading || !check(shots)) return;
    setSheetOpen(false);
    void takes.compute(shots, versions);
  }

  function stitch() {
    if (new Set(picked.map((t) => t!.orientation)).size > 1) {
      runner.setError({
        message: "Wybrane ujęcia mają różne orientacje.",
        hint: "Policz jeszcze raz te sprzed zmiany orientacji.",
      });
      return;
    }
    setSheetOpen(false);
    void takes.stitch();
  }

  function swapProject(next: ShotProject) {
    replaceProject(next);
    setProject(next);
    setPrevious(loadPrevious());
    setErrors({});
    setOpenScenes(new Set([next.scenes[0]!.id]));
  }

  function split(shot: Shot) {
    const parts = splitScript(shot.text, Math.max(shot.durationSec, (countCuts(shot.text) + 1) * SHOT_LIMITS.defaultSec));
    if (!parts) return;
    update((p) => ({
      ...p,
      look: p.look.trim() || parts.look,
      shots: p.shots
        .flatMap((s) => (s.id === shot.id ? parts.shots.map((x) => newShot(s.sceneId, x.text, x.durationSec)) : [s]))
        .slice(0, SHOT_LIMITS.maxShots),
    }));
  }

  /** Jedyne ujęcie sceny nie może z niej wyjść, bo scena zostałaby pusta. */
  function canMove(index: number, by: number): boolean {
    const shot = project.shots[index]!;
    const other = project.shots[index + by];
    return Boolean(other && (other.sceneId === shot.sceneId || shotsIn(sceneOf(project, shot)).length > 1));
  }

  function move(index: number, by: number) {
    const sceneId = project.shots[index + by]!.sceneId;
    if (sceneId !== project.shots[index]!.sceneId) {
      // Na granicy scen ujęcie zmienia tylko scenę, a kolejność w filmie zostaje.
      patchShot(project.shots[index]!.id, { sceneId });
      setOpen(sceneId, true);
      return;
    }
    update((p) => {
      const shots = [...p.shots];
      const [shot] = shots.splice(index, 1);
      shots.splice(index + by, 0, shot!);
      return { ...p, shots };
    });
  }

  function moveScene(index: number, by: number) {
    update((p) => {
      const scenes = [...p.scenes];
      const [scene] = scenes.splice(index, 1);
      scenes.splice(index + by, 0, scene!);
      return arrange({ ...p, scenes });
    });
  }

  const addShot = (scene: Scene) => update((p) => arrange({ ...p, shots: [...p.shots, newShot(scene.id)] }));

  function addScene() {
    const scene = newScene();
    update((p) => ({ ...p, scenes: [...p.scenes, scene], shots: [...p.shots, newShot(scene.id)] }));
    setOpen(scene.id, true);
  }

  function remove(shots: Shot[]) {
    takes.dropShots(shots);
    setRemoving(null);
    const gone = new Set(shots.map((s) => s.id));
    update((p) =>
      arrange({
        ...p,
        shots: p.shots.filter((s) => !gone.has(s.id)),
        takes: p.takes.filter((t) => !gone.has(t.shotId) || t.status === "pending"),
      })
    );
  }

  async function pickStart(shotId: string, load: () => Promise<File | null | undefined>) {
    setErrors((e) => ({ ...e, [shotId]: { ...e[shotId], start: undefined } }));
    setUploading(shotId);
    try {
      const raw = await load();
      if (!raw) return;
      const { file, width, height } = await normalizeImageForUpload(raw);
      // Laptop czyta plik dopiero, gdy ujęcie dojdzie do głosu, więc dwa ujęcia nie mogą dzielić nazwy.
      const unique = new File([file], `${Date.now().toString(36)}-${file.name}`, { type: file.type });
      patchShot(shotId, { start: await uploadStartImage(unique, { width, height }) });
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : START_IMAGE_ERROR;
      setErrors((e) => ({ ...e, [shotId]: { ...e[shotId], start: message } }));
    } finally {
      setUploading(null);
    }
  }

  function download(ref: MediaRef) {
    downloadMedia(mediaUrl(ref), ref.filename).catch((err: Error) => runner.setError({ message: err.message }));
  }

  const grouped = project.scenes.length > 1 || Boolean(project.scenes[0]!.title || project.scenes[0]!.look);
  const full = project.shots.length >= SHOT_LIMITS.maxShots;
  const isOpen = (scene: Scene) => !grouped || openScenes.has(scene.id);
  const shotsIn = (scene: Scene) => project.shots.filter((s) => s.sceneId === scene.id);
  const setOpen = (id: string, open: boolean) =>
    setOpenScenes((old) => {
      const next = new Set(old);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });

  function sceneStatus(shots: Shot[]): string {
    const running = shots.findIndex((s) => s.id === current?.shotId);
    const ready = shots.filter((s) => pickedTake(project, s)).length;
    return [
      `${shots.length} ${plural(shots.length, "ujęcie", "ujęcia", "ujęć")}`,
      filmLength(shots.reduce((n, s) => n + s.durationSec, 0)),
      running >= 0
        ? `liczę ujęcie ${project.shots.indexOf(shots[running]!) + 1}`
        : ready
          ? ready === shots.length
            ? "gotowa"
            : `${ready} z ${shots.length} gotowe`
          : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }

  const sceneHeader = (scene: Scene, n: number, place: "form" | "stage") => {
    const shots = shotsIn(scene);
    const wrong = place === "form" && shots.some((s) => errors[s.id]?.text || errors[s.id]?.start);
    return (
      <h2>
        <button
          type="button"
          className="flex min-h-11 w-full items-center gap-2 py-1 text-left"
          aria-expanded={isOpen(scene)}
          onClick={() => setOpen(scene.id, !isOpen(scene))}
        >
          <IconChevronDown className={`shrink-0 transition-transform ${isOpen(scene) ? "" : "-rotate-90"}`} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">
              Scena {n + 1}
              {scene.title.trim() ? `: ${scene.title.trim()}` : ""}
            </span>
            <span className={`tnum block text-xs font-normal ${wrong ? "text-danger" : "text-ink-2"}`}>
              {wrong ? "Popraw opis ujęcia" : sceneStatus(shots)}
            </span>
          </span>
        </button>
      </h2>
    );
  };

  const sceneFields = (scene: Scene, n: number) => {
    const shots = shotsIn(scene);
    return (
      <div className="space-y-3">
        <div className="flex items-end gap-1">
          <label className="min-w-0 flex-1">
            <span className="label mb-1.5">Nazwa sceny</span>
            <input
              className="field"
              value={scene.title}
              maxLength={SCENE_TITLE_MAX}
              placeholder="Tylko dla Ciebie, np. Przystań"
              onChange={(e) => patchScene(scene.id, { title: e.target.value })}
            />
          </label>
          <button type="button" className="btn btn-quiet btn-icon" disabled={n === 0} onClick={() => moveScene(n, -1)} aria-label={`Przesuń scenę ${n + 1} wcześniej`}>
            <IconChevronDown className="rotate-180" />
          </button>
          <button type="button" className="btn btn-quiet btn-icon" disabled={n === project.scenes.length - 1} onClick={() => moveScene(n, 1)} aria-label={`Przesuń scenę ${n + 1} później`}>
            <IconChevronDown />
          </button>
          <button type="button" className="btn btn-quiet btn-icon" disabled={project.scenes.length === 1} onClick={() => setRemoving(scene.id)} aria-label={`Usuń scenę ${n + 1}`}>
            <IconClose />
          </button>
        </div>
        {removing === scene.id ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
            <p className="flex-1">
              Usunąć scenę i {shots.length} {plural(shots.length, "ujęcie", "ujęcia", "ujęć")}?
            </p>
            <button type="button" className="btn" onClick={() => setRemoving(null)}>
              Zostaw
            </button>
            <button type="button" className="btn text-danger" onClick={() => remove(shots)}>
              Usuń
            </button>
          </div>
        ) : null}
        <PromptField
          compact={!isDesktop}
          value={scene.look}
          maxLength={LOOK_MAX}
          onChange={(look) => patchScene(scene.id, { look })}
          onSubmit={() => compute(missing, project.versions)}
          label="Miejsce i światło tej sceny"
          placeholder="Np. drewniana przystań o świcie, mgła nad wodą. Trafi do każdego ujęcia tej sceny."
        />
      </div>
    );
  };

  const shotFields = (shot: Shot) => {
    const i = project.shots.indexOf(shot);
    return (
      <li key={shot.id} data-shot={shot.id} className="space-y-2 border-t border-line pt-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold">Ujęcie {i + 1}</p>
          <div className="-my-2 flex">
            <button type="button" className="btn btn-quiet btn-icon" disabled={!canMove(i, -1)} onClick={() => move(i, -1)} aria-label={`Przesuń ujęcie ${i + 1} wcześniej`}>
              <IconChevronDown className="rotate-180" />
            </button>
            <button type="button" className="btn btn-quiet btn-icon" disabled={!canMove(i, 1)} onClick={() => move(i, 1)} aria-label={`Przesuń ujęcie ${i + 1} później`}>
              <IconChevronDown />
            </button>
            <button type="button" className="btn btn-quiet btn-icon" disabled={project.shots.length === 1} onClick={() => remove([shot])} aria-label={`Usuń ujęcie ${i + 1}`}>
              <IconClose />
            </button>
          </div>
        </div>
        <PromptField
          value={shot.text}
          onChange={(text) => {
            patchShot(shot.id, { text });
            if (errors[shot.id]?.text) setErrors((e) => ({ ...e, [shot.id]: { ...e[shot.id], text: undefined } }));
          }}
          onSubmit={() => compute(missing, project.versions)}
          label={`Co widać w ujęciu ${i + 1}`}
          placeholder="Jeden kadr i jedna czynność: kto, co robi, skąd patrzy kamera, co słychać."
          error={errors[shot.id]?.text}
        >
          {countCuts(shot.text) > 0 ? (
            <button type="button" className="btn mt-1.5" onClick={() => split(shot)}>
              Podziel na ujęcia ({countCuts(shot.text) + 1})
            </button>
          ) : null}
          {project.music.trim() && mentionsMusic(shot.text) ? (
            <p className="mt-1.5 text-xs text-warn">
              Ten opis prosi o własną muzykę, a film ma już wspólną. Usuń ją stąd, żeby się nie nakładały.
            </p>
          ) : null}
        </PromptField>
        <label className="flex items-center gap-3 text-sm">
          <span className="text-ink-2">Czas</span>
          <input
            type="range"
            min={SHOT_LIMITS.minSec}
            max={SHOT_LIMITS.maxSec}
            step={1}
            value={shot.durationSec}
            onChange={(e) => patchShot(shot.id, { durationSec: clampShotSec(Number(e.target.value)) })}
            className="h-11 min-w-0 flex-1 cursor-pointer"
          />
          <output className="tnum w-9 text-right font-mono font-medium">{shot.durationSec} s</output>
        </label>
        <ShotStart
          previewUrl={startPreviewUrl(shot.start)}
          target={target}
          busy={uploading === shot.id}
          error={errors[shot.id]?.start ?? null}
          note={shot.start?.dims ? cropInfo(shot.start.dims, target).note : null}
          onPickFile={(file) => void pickStart(shot.id, async () => file)}
          onOpenGallery={() => setGalleryFor(shot.id)}
          onClear={() => patchShot(shot.id, { start: null })}
        />
      </li>
    );
  };

  const form = (
    <>
      <ScenarioBox
        disabled={busy || uploading !== null}
        onSubmit={(scenario) => swapProject(projectFromScenario(scenario, project))}
      />
      <div>
        <PromptField
          maxLength={LOOK_MAX}
          value={project.look}
          onChange={(look) => patch({ look })}
          onSubmit={() => compute(missing, project.versions)}
          label="Wygląd całego filmu"
          placeholder="Np. realistyczny film przygodowy, zaśnieżony las nocą, niebieskie światło księżyca, padający śnieg."
        />
        <p className="mt-1.5 text-xs text-ink-2">
          Tylko to, co pasuje do każdego ujęcia. Przedmiot wpisany tutaj pojawi się w całym filmie.
        </p>
      </div>
      <div>
        <PromptField
          maxLength={CHARACTERS_MAX}
          value={project.characters}
          onChange={(text) => patch({ characters: text })}
          onSubmit={() => compute(missing, project.versions)}
          label="Postacie"
          placeholder={"@kobieta: elegancka starsza pani, srebrne loki, bordowy płaszcz\n@mężczyzna: wysoki, siwiejąca broda, skórzany płaszcz"}
        />
        <p className="mt-1.5 text-xs text-ink-2">
          Po jednej w linii. Gdy w ujęciu napiszesz @kobieta, model dostanie cały jej opis, więc będzie wyglądać podobnie w każdym.
        </p>
      </div>

      {project.scenes.map((scene, n) => (
        <div key={scene.id} className={grouped ? "border-t border-line-strong pt-2" : ""}>
          {grouped ? sceneHeader(scene, n, "form") : null}
          {isOpen(scene) ? (
            <div className="space-y-5">
              {grouped ? sceneFields(scene, n) : null}
              <ol className="space-y-5">{shotsIn(scene).map((shot) => shotFields(shot))}</ol>
              <button type="button" className="btn w-full" disabled={full} onClick={() => addShot(scene)}>
                <IconPlus /> Dodaj ujęcie
              </button>
            </div>
          ) : null}
        </div>
      ))}
      <div className="border-t border-line pt-4">
        <button type="button" className="btn w-full" disabled={full} onClick={addScene}>
          <IconPlus /> Dodaj scenę
        </button>
        {full ? (
          <p className="mt-1.5 text-xs text-ink-2">Film może mieć najwyżej {SHOT_LIMITS.maxShots} ujęć.</p>
        ) : null}
      </div>

      <div className="space-y-5 border-t border-line pt-4">
        <div>
          <p className="label mb-1.5">Orientacja</p>
          <Segmented
            label="Orientacja"
            value={project.orientation}
            onChange={(orientation) => patch({ orientation })}
            options={VIDEO_ORIENTATION_OPTIONS.filter((o) => o.id !== "auto").map((o) => ({
              id: o.id as VideoOrientationResolved,
              label: o.label,
            }))}
          />
        </div>
        <div>
          <p className="label mb-1.5">Wersje każdego ujęcia</p>
          <Segmented
            label="Wersje każdego ujęcia"
            value={project.versions}
            onChange={(versions) => patch({ versions })}
            options={[1, 2, 3].map((n) => ({ id: n, label: String(n) }))}
          />
          <p className="mt-1.5 text-xs text-ink-2">
            Pojedyncza wersja czasem się psuje. Z dwóch wybierasz lepszą.
          </p>
        </div>
        <div className="space-y-2">
          <PromptField
            maxLength={MUSIC_MAX}
            value={project.music}
            onChange={(music) => patch({ music })}
            onSubmit={() => compute(missing, project.versions)}
            label="Muzyka całego filmu (opcjonalnie)"
            placeholder="Np. romantyczna muzyka filmowa, smyczki i fortepian, narasta pod koniec"
          />
          {project.music.trim() ? (
            <Segmented
              label="Tempo muzyki"
              value={project.bpm}
              onChange={(bpm) => patch({ bpm })}
              options={MUSIC_TEMPOS}
            />
          ) : null}
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
            <input type="checkbox" checked={project.sound} onChange={(e) => patch({ sound: e.target.checked })} />
            Zostaw głosy i odgłosy z ujęć
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" disabled={busy} onClick={() => swapProject(emptyProject())}>
            Zacznij nowy film
          </button>
          {previous ? (
            <button type="button" className="btn" disabled={busy} onClick={() => swapProject(previous)}>
              Wróć do poprzedniego
            </button>
          ) : null}
        </div>
      </div>
    </>
  );

  const count = missing.length * project.versions;
  const estimate = missing.reduce((n, s) => n + s.durationSec, 0) * project.versions;
  const computeLabel = canStitch
    ? `Przelicz zmienione (${missing.length})`
    : missing.length === project.shots.length
      ? "Policz ujęcia"
      : `Policz brakujące (${missing.length})`;
  const summary = missing.length
    ? `${count} ${plural(count, "klip", "klipy", "klipów")}, około ${minutes(shotsEstimateMs(estimate))} liczenia. Film: ${filmLength(filmSec)}.`
    : `Film będzie miał ${filmLength(filmSec)}.`;

  const settingsButton = isDesktop ? null : (
    <button type="button" onClick={() => setSheetOpen(true)} className="btn min-h-12 shrink-0 px-3">
      <IconSliders /> Ujęcia
    </button>
  );
  const bar = (
    <div className="space-y-2">
      <RunBar
        runner={runner}
        kind="video"
        label={missing.length ? computeLabel : "Sklej film"}
        onGenerate={() => (missing.length ? compute(missing, project.versions) : stitch())}
        disabled={uploading !== null || (missing.length === 0 && !canStitch)}
        disabledReason={uploading ? "Poczekaj, aż obraz się wgra." : "Wybierz po jednej wersji każdego ujęcia."}
        leading={settingsButton}
      />
      {busy ? (
        runner.view ? (
          <p className="tnum text-xs text-ink-2">
            {[runner.view.percent === null ? null : `${runner.view.percent}% całości`, remainingLabel(runner.view)]
              .filter(Boolean)
              .join(", ")}
          </p>
        ) : null
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="tnum text-xs text-ink-2">{summary}</p>
          {missing.length && canStitch ? (
            <button type="button" className="btn" onClick={stitch}>
              Sklej z obecnych wersji
            </button>
          ) : null}
        </div>
      )}
    </div>
  );

  const stage = (
    <div className="thin-scroll min-h-0 flex-1 lg:overflow-y-auto">
      <div ref={topRef} />
      {isDesktop ? null : <div className="px-3 pt-3">{modeSwitch}</div>}
      <div className={`p-3 lg:p-6 ${grouped ? "space-y-4" : "space-y-8"}`}>
        {project.result ? (
          <section aria-label="Gotowy film" className="space-y-3">
            <video
              key={project.result.filename}
              src={mediaUrl(project.result)}
              controls
              playsInline
              preload="metadata"
              className="mx-auto max-h-[60dvh] max-w-full rounded-sm bg-black"
            />
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button type="button" className="btn" onClick={() => download(project.result!)}>
                <IconDownload /> Pobierz film
              </button>
              <button type="button" className="btn" disabled={busy || !canStitch} onClick={stitch}>
                <IconRepeat /> {project.music.trim() ? "Sklej z inną muzyką" : "Sklej jeszcze raz"}
              </button>
            </div>
          </section>
        ) : null}
        {project.scenes.map((scene, n) => {
          const todo = missing.filter((s) => s.sceneId === scene.id);
          return (
            <section key={scene.id} aria-label={grouped ? `Scena ${n + 1}` : undefined} className={grouped ? "border-t border-line-strong pt-2" : ""}>
              {grouped ? (
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">{sceneHeader(scene, n, "stage")}</div>
                  {todo.length ? (
                    <button
                      type="button"
                      className="btn shrink-0"
                      disabled={(busy && !current) || takes.sending || uploading !== null}
                      onClick={() => compute(todo, project.versions)}
                    >
                      Policz scenę ({todo.length})
                    </button>
                  ) : null}
                </div>
              ) : null}
              {isOpen(scene) ? (
                <div className={`space-y-8 ${grouped ? "pt-4" : ""}`}>
                {shotsIn(scene).map((shot) => (
                  <ShotRow
                    key={shot.id}
                    index={project.shots.indexOf(shot)}
                    project={project}
                    shot={shot}
                    ratio={target.width / target.height}
                    current={current}
                    runLabel={runner.run && takeView ? phaseLabel({ ...runner.run, chunkInfo: null }, takeView) : null}
                    percent={takeView?.percent ?? null}
                    stages={current?.shotId === shot.id && takeView ? <StageList view={takeView} /> : null}
                    playing={playing}
                    onPlay={setPlaying}
                    onPick={(take) => patchShot(shot.id, { pick: take.promptId })}
                    onMore={() => compute([shot], 1)}
                    disabled={(busy && !current) || takes.sending || uploading !== null}
                  />
                ))}
                </div>
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );

  return (
    <>
      <StudioFrame
        isDesktop={isDesktop}
        title="Film z ujęć"
        panel={
          <>
            {modeSwitch}
            {form}
          </>
        }
        runBar={bar}
        stage={stage}
        mobileDock={null}
        sheet={form}
        sheetTitle="Ujęcia i ustawienia"
        sheetOpen={sheetOpen && !isDesktop}
        onSheetClose={() => setSheetOpen(false)}
      />
      <GalleryPicker
        open={galleryFor !== null}
        onClose={() => setGalleryFor(null)}
        onPick={(item: GalleryItem) => {
          const shotId = galleryFor!;
          setGalleryFor(null);
          void pickStart(shotId, async () => {
            const res = await fetch(item.url);
            if (!res.ok) throw new Error("Nie udało się pobrać obrazu z galerii.");
            const blob = await res.blob();
            return new File([blob], item.name || "start.png", { type: blob.type || "image/png" });
          });
        }}
      />
    </>
  );
}

/** Cały scenariusz naraz: strona sama dzieli go na sceny i ujęcia. */
function ScenarioBox({ disabled, onSubmit }: { disabled: boolean; onSubmit: (scenario: Scenario) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const scenario = useMemo(() => parseScenario(text), [text]);
  const shots = scenario?.scenes.flatMap((s) => s.shots) ?? [];

  function submit() {
    if (!scenario || disabled) return;
    onSubmit(scenario);
    setText("");
    setOpen(false);
  }

  if (!open) {
    return (
      <button type="button" className="btn w-full" onClick={() => setOpen(true)}>
        Wklej cały scenariusz
      </button>
    );
  }
  return (
    <div className="space-y-2">
      <PromptField
        value={text}
        maxLength={SCENARIO_MAX}
        onChange={setText}
        onSubmit={submit}
        label="Cały scenariusz"
        placeholder={
          "Wygląd: realistyczny film, ciepłe kolory\nMuzyka: spokojne pianino\n@Jan: starszy latarnik, siwa broda\n\nScena 1: Przystań\nMiejsce: drewniany pomost o świcie, mgła\nUjęcie 1 (6 s): @Jan idzie pomostem.\nUjęcie 2 (5 s): Zbliżenie na latarnię."
        }
      />
      <p className="text-xs text-ink-2">
        Zacznij sceny od „Scena 1”, a ujęcia od „Ujęcie 1”, punktu albo nowego akapitu.
      </p>
      {scenario ? (
        <p role="status" className="tnum text-sm">
          {scenario.scenes.length} {plural(scenario.scenes.length, "scena", "sceny", "scen")}, {shots.length}{" "}
          {plural(shots.length, "ujęcie", "ujęcia", "ujęć")}, film {filmLength(shots.reduce((n, s) => n + s.durationSec, 0))}
        </p>
      ) : null}
      {scenario?.dropped ? (
        <p className="text-xs text-warn">
          Film może mieć najwyżej {SHOT_LIMITS.maxShots} ujęć. Pominę ostatnie: {scenario.dropped}.
        </p>
      ) : null}
      {scenario?.shortened ? (
        <p className="text-xs text-warn">
          Za długie ujęcia skrócę do {SHOT_LIMITS.maxSec} s ({scenario.shortened}). Możesz je podzielić w tekście.
        </p>
      ) : null}
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary flex-1" disabled={!scenario || disabled} onClick={submit}>
          Rozpisz na sceny
        </button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>
          Zamknij
        </button>
      </div>
      <p className="text-xs text-ink-2">Zastąpi obecny film. Wrócisz do niego przyciskiem na dole formularza.</p>
    </div>
  );
}

/** Każde ujęcie ma własne pole pliku. */
function ShotStart(props: Omit<React.ComponentProps<typeof StartImagePicker>, "inputRef" | "compact" | "optional" | "onShow">) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  return (
    <StartImagePicker {...props} compact optional inputRef={inputRef} onShow={() => inputRef.current?.click()} />
  );
}

function ShotRow({
  index,
  project,
  shot,
  ratio,
  current,
  runLabel,
  percent,
  stages,
  playing,
  onPlay,
  onPick,
  onMore,
  disabled,
}: {
  index: number;
  project: ShotProject;
  shot: Shot;
  ratio: number;
  /** Klip, który laptop liczy w tej chwili (dowolnego ujęcia). */
  current: Take | null;
  runLabel: string | null;
  percent: number | null;
  stages: React.ReactNode;
  playing: string | null;
  onPlay: (id: string | null) => void;
  onPick: (take: Take) => void;
  onMore: () => void;
  disabled: boolean;
}) {
  const takes = takesOf(project, shot);
  const key = takeKey(project, shot);
  return (
    <section aria-label={`Ujęcie ${index + 1}`}>
      <div className="mb-2 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">
            Ujęcie {index + 1} <span className="tnum font-normal text-ink-2">· {shot.durationSec} s</span>
          </h2>
          <p className="line-clamp-2 text-sm text-ink-2">{shot.text.trim() || "Bez opisu"}</p>
        </div>
        {takes.length > 0 ? (
          <button type="button" className="btn shrink-0" disabled={disabled} onClick={onMore}>
            <IconPlus /> Jeszcze jedna
          </button>
        ) : null}
      </div>
      <ul className={`grid gap-3 ${ratio < 1 ? "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4" : "sm:grid-cols-2 2xl:grid-cols-3"}`}>
        {takes.length === 0 ? (
          <li
            className="flex items-center justify-center rounded-sm border border-dashed border-line-strong bg-surface p-3 text-center text-sm text-ink-2"
            style={{ aspectRatio: ratio }}
          >
            Jeszcze niepoliczone
          </li>
        ) : null}
        {takes.map((take, i) => {
          const chosen = take.promptId === shot.pick;
          const running = take.promptId === current?.promptId;
          return (
            <li key={take.promptId} className="min-w-0">
              <div
                className={`relative overflow-hidden rounded-sm bg-surface ${chosen ? "outline outline-2 outline-offset-2 outline-ink" : ""}`}
                style={{ aspectRatio: ratio }}
              >
                {take.file && playing === take.promptId ? (
                  <video src={mediaUrl(take.file)} controls autoPlay loop playsInline className="h-full w-full bg-black" />
                ) : take.file ? (
                  <button
                    type="button"
                    className="block h-full w-full"
                    onClick={() => onPlay(take.promptId)}
                    aria-label={`Odtwórz ujęcie ${index + 1}, wersja ${i + 1}`}
                  >
                    <VideoFrame url={mediaUrl(take.file)} />
                    <span className="absolute inset-0 flex items-center justify-center">
                      <span className="rounded-full bg-veil p-3">
                        <IconPlay />
                      </span>
                    </span>
                  </button>
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-1 p-3 text-center text-sm">
                    {take.status === "failed" ? (
                      <p className="text-danger">{take.error}</p>
                    ) : running ? (
                      <>
                        <p className="tnum font-mono text-2xl font-medium">{percent === null ? "…" : `${percent}%`}</p>
                        <p>{runLabel ?? "Zaraz zaczynam"}</p>
                      </>
                    ) : (
                      <p className="text-ink-2">W kolejce</p>
                    )}
                    {running ? (
                      <span aria-hidden className="absolute inset-x-0 bottom-0 h-1 bg-line">
                        <span
                          className="block h-full origin-left bg-action transition-transform duration-500"
                          style={{ transform: `scaleX(${(percent ?? 0) / 100})` }}
                        />
                      </span>
                    ) : null}
                  </div>
                )}
              </div>
              {take.file ? (
                <button
                  type="button"
                  className={`btn mt-2 w-full ${chosen ? "btn-primary" : ""}`}
                  aria-pressed={chosen}
                  onClick={() => onPick(take)}
                >
                  {chosen ? "W filmie" : "Wybierz"}
                </button>
              ) : null}
              {take.key !== key ? (
                <p className="mt-1 text-xs text-ink-2">Sprzed zmiany opisu lub ustawień</p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {stages ? <div className="-mx-3 mt-3 lg:-mx-6">{stages}</div> : null}
    </section>
  );
}
