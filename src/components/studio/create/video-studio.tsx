"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ImageNormalizeError,
  normalizeImageForUpload,
} from "@/lib/studio/normalize-image-client";
import { isLtxScript } from "@/lib/studio/ltx-prompt";
import { countCuts } from "@/lib/studio/shot-film";
import type { GalleryItem, Recipe } from "@/lib/studio/types";
import {
  DEFAULT_VIDEO_ENGINE,
  LTX_UI_LIMITS,
  ltxEstimateMinutes,
  ltxSceneTimes,
  VIDEO_ORIENTATION_LAST_KEY,
  VIDEO_ORIENTATION_OPTIONS,
  VIDEO_ORIENTATION_STORAGE_KEY,
  WAN_CHUNK_LENGTH_OPTIONS,
  WAN_CHUNK_PREFERRED_FAST,
  WAN_CHUNK_QUALITY_720,
  WAN_CHUNK_SMOKE,
  WAN_FPS_OPTIONS,
  WAN_UI_LIMITS,
  clampLtxDuration,
  isChunkedVideoEngine,
  parseVideoOrientationMode,
  parseVideoOrientationResolved,
  planLtxVideo,
  planWanVideo,
  resolveVideoOrientation,
  snapWanFps,
  videoSizeForOrientation,
  type VideoEngineId,
  type VideoOrientationMode,
  type VideoOrientationResolved,
  type WanChunkLengthOption,
} from "@/lib/studio/workflow-builder";
import { readJson, useIsDesktop, writeJson } from "../ui/client";
import { Disclosure, NumberInput, Segmented } from "../ui/controls";
import { IconDice, IconSliders } from "../ui/icons";
import { Filmstrip } from "./filmstrip";
import { clearHandoff, peekHandoff } from "./handoff";
import { downloadMedia, itemUrl, type StudioItem } from "./media";
import { ModelPromptPreview, PromptField } from "./prompt-field";
import { RunBar } from "./run-bar";
import { ResultBar, Stage, fitStyle } from "./stage";
import {
  CropFrame,
  GalleryPicker,
  StartImagePicker,
  cropInfo,
  type Dims,
} from "./start-image";
import {
  START_IMAGE_ERROR,
  startFromName,
  startPreviewUrl,
  uploadStartImage,
  type StartImage,
} from "./start-file";
import { StudioFrame } from "./studio-frame";
import {
  submitErrorFrom,
  useJobRunner,
  type ChunkInfo,
  type Finished,
} from "./use-job-runner";
import { usePromptPreview } from "./use-prompt-preview";
import { useRecent } from "./use-recent";
import { Viewer } from "./viewer";

const FORM_KEY = "aigen.form.video";
const START_KEY = "aigen.video.start";

type VideoForm = {
  prompt: string;
  /** Opisy scen 2 i 3 (LTX-2.5 powyżej 30 s). Zostają, gdy film chwilowo się skróci. */
  scenes: string[];
  engine: VideoEngineId;
  durationSec: number;
  fps: number;
  upsample: boolean;
  postRife: boolean;
  postUpscale: boolean;
  wanChunkMax: WanChunkLengthOption;
  seedLocked: boolean;
  seed: string;
};

const ENGINE_NOTES: Record<VideoEngineId, string> = {
  ltx: "Z obrazu albo z samego opisu, z dźwiękiem, do 60 s. Powyżej 30 s opisujesz film scenami.",
  wan: "Tylko z obrazu startowego, bez dźwięku, do 60 s. Około 2 minut na każde 5 s filmu.",
};

function defaultForm(): VideoForm {
  return {
    prompt: "",
    scenes: [],
    engine: DEFAULT_VIDEO_ENGINE,
    durationSec: LTX_UI_LIMITS.defaultDurationSec,
    fps: LTX_UI_LIMITS.defaultFps,
    upsample: true,
    postRife: false,
    postUpscale: false,
    wanChunkMax: WAN_CHUNK_PREFERRED_FAST,
    seedLocked: false,
    seed: "",
  };
}

function limitsFor(engine: VideoEngineId) {
  return engine === "wan" ? WAN_UI_LIMITS : LTX_UI_LIMITS;
}

function clampDuration(engine: VideoEngineId, value: number): number {
  if (engine === "ltx") return clampLtxDuration(value);
  const v = Number.isFinite(value) ? value : WAN_UI_LIMITS.defaultDurationSec;
  return Math.min(WAN_UI_LIMITS.maxDurationSec, Math.max(1, Math.round(v * 2) / 2));
}

function loadForm(): VideoForm {
  const base = defaultForm();
  const stored = readJson<Partial<VideoForm>>(FORM_KEY);
  if (!stored || typeof stored !== "object") return base;
  const engine: VideoEngineId = stored.engine === "wan" ? "wan" : "ltx";
  return {
    ...base,
    prompt: typeof stored.prompt === "string" ? stored.prompt : "",
    scenes: Array.isArray(stored.scenes) ? stored.scenes.map((s) => (typeof s === "string" ? s : "")).slice(0, 2) : [],
    engine,
    durationSec: clampDuration(engine, Number(stored.durationSec ?? base.durationSec)),
    fps: engine === "wan" ? snapWanFps(Number(stored.fps ?? 16)) : LTX_UI_LIMITS.defaultFps,
    upsample: stored.upsample !== false,
    postRife: engine === "wan" && Boolean(stored.postRife),
    postUpscale: engine === "wan" && Boolean(stored.postUpscale),
    wanChunkMax: (WAN_CHUNK_LENGTH_OPTIONS as readonly number[]).includes(Number(stored.wanChunkMax))
      ? (Number(stored.wanChunkMax) as WanChunkLengthOption)
      : base.wanChunkMax,
    seedLocked: Boolean(stored.seedLocked) && Boolean(stored.seed),
    seed: typeof stored.seed === "string" ? stored.seed : "",
  };
}

function formFromRecipe(recipe: Recipe, base: VideoForm, lockSeed: boolean): VideoForm {
  const engine: VideoEngineId = recipe.engine === "wan" ? "wan" : "ltx";
  return {
    ...base,
    prompt: recipe.prompt,
    scenes: recipe.scenes ?? [],
    engine,
    durationSec: clampDuration(engine, recipe.durationSec ?? base.durationSec),
    fps: engine === "wan" ? snapWanFps(recipe.fps ?? 16) : LTX_UI_LIMITS.defaultFps,
    upsample: recipe.upsample ?? base.upsample,
    postRife: engine === "wan" ? base.postRife : false,
    postUpscale: engine === "wan" ? base.postUpscale : false,
    seedLocked: lockSeed && recipe.seed != null,
    seed: recipe.seed != null ? String(recipe.seed) : "",
  };
}

/** Opisy scen 2…N, które ten film naprawdę ma. */
function extraScenes(form: VideoForm): string[] {
  if (form.engine !== "ltx") return [];
  const count = planLtxVideo({ durationSec: form.durationSec }).chunkPlan?.chunkCount ?? 1;
  return Array.from({ length: count - 1 }, (_, i) => form.scenes[i] ?? "");
}

type Orientation = {
  mode: VideoOrientationMode;
  last: VideoOrientationResolved | null;
};

/** Film z zapisanych ustawień ma wyjść w tej samej orientacji co poprzednio. */
function orientationFromRecipe(recipe: Recipe): Orientation | null {
  if (!recipe.width || !recipe.height) return null;
  const mode: VideoOrientationResolved = recipe.height > recipe.width ? "portrait" : "landscape";
  return { mode, last: mode };
}

function readOrientation(): Orientation {
  try {
    return {
      mode: parseVideoOrientationMode(window.localStorage.getItem(VIDEO_ORIENTATION_STORAGE_KEY)),
      last: parseVideoOrientationResolved(window.localStorage.getItem(VIDEO_ORIENTATION_LAST_KEY)),
    };
  } catch {
    return { mode: "auto", last: null };
  }
}

export function VideoStudio({
  modeSwitch,
  onSplit,
  onFilm,
}: {
  /** Przełącznik „Jeden film / Z ujęć”. */
  modeSwitch: React.ReactNode;
  /** Przenosi scenariusz z cięciami do filmu z osobnych ujęć. */
  onSplit: (script: { text: string; durationSec: number; orientation: VideoOrientationResolved }) => void;
  /** Film sklejony z ujęć otwiera się w swoim formularzu. */
  onFilm: (recipe: Recipe) => void;
}) {
  const isDesktop = useIsDesktop();
  const uid = useId();
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const scene2Ref = useRef<HTMLTextAreaElement | null>(null);
  const scene3Ref = useRef<HTMLTextAreaElement | null>(null);
  const sceneRefs = useMemo(() => [scene2Ref, scene3Ref], []);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const startFileRef = useRef<File | null>(null);

  const [bootRecipe] = useState(() => peekHandoff("recipe", "video"));
  const [bootStart] = useState(() => peekHandoff("start"));

  const [form, setForm] = useState<VideoForm>(() => {
    const stored = loadForm();
    return bootRecipe ? formFromRecipe(bootRecipe.recipe, stored, bootRecipe.mode === "fill") : stored;
  });
  const patch = useCallback((p: Partial<VideoForm>) => setForm((f) => ({ ...f, ...p })), []);
  useEffect(() => {
    writeJson(FORM_KEY, form);
  }, [form]);

  const [start, setStart] = useState<StartImage | null>(() => {
    if (bootStart) return null;
    if (bootRecipe) return startFromName(bootRecipe.recipe.startImage);
    const stored = readJson<StartImage>(START_KEY);
    return stored && typeof stored.name === "string" && stored.name ? stored : null;
  });
  useEffect(() => {
    writeJson(START_KEY, start);
  }, [start]);
  /** Podgląd świeżo wybranego pliku (zanim laptop go odda). */
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  useEffect(() => {
    return () => {
      if (localPreview) URL.revokeObjectURL(localPreview);
    };
  }, [localPreview]);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);

  const [orientation, setOrientation] = useState<Orientation>(
    () => (bootRecipe ? orientationFromRecipe(bootRecipe.recipe) : null) ?? readOrientation()
  );

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compareId, setCompareId] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const [watchRun, setWatchRun] = useState(true);
  /** Na podglądzie: obraz startowy z kadrem albo gotowy film. */
  const [view, setView] = useState<"start" | "result">(() =>
    bootStart || bootRecipe ? "start" : "result"
  );
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [sceneError, setSceneError] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const recent = useRecent("video");
  const { addFront, refresh } = recent;

  const onFinished = useCallback(
    (finished: Finished) => {
      addFront(finished.items);
      setSelectedId(finished.items[0]!.id);
      setView("result");
      setWatchRun(false);
      void refresh();
    },
    [addFront, refresh]
  );

  const runner = useJobRunner({ kind: "video", onFinished });
  const { run, start: startJob, adopt, setNote, setError: setRunError } = runner;
  const busy = run !== null;

  const limits = limitsFor(form.engine);
  const resolved = resolveVideoOrientation({
    mode: orientation.mode,
    width: start?.dims?.width,
    height: start?.dims?.height,
    lastExplicit: orientation.last,
  });
  const target = videoSizeForOrientation(form.engine, resolved);
  const plan =
    form.engine === "wan"
      ? planWanVideo({
          width: target.width,
          height: target.height,
          fps: form.fps,
          durationSec: form.durationSec,
          maxPerChunk: form.wanChunkMax,
        })
      : planLtxVideo({ width: target.width, height: target.height, durationSec: form.durationSec });
  const scenes = extraScenes(form);
  const sceneTimes = form.engine === "ltx" && plan.chunkPlan ? ltxSceneTimes(plan.chunkPlan) : [];
  const sceneLabel = (i: number) =>
    `Scena ${i + 1} z ${sceneTimes.length} (${sceneTimes[i]!.from}–${sceneTimes[i]!.to} s)`;
  const isScript = isLtxScript(form.prompt);
  const cuts = countCuts(form.prompt);
  const upsampleActive = form.upsample && form.engine === "ltx" && !isScript;
  const previewUrl = localPreview ?? startPreviewUrl(start);
  const crop = cropInfo(start?.dims ?? null, target);

  const preview = usePromptPreview({
    prompt: form.prompt,
    negativePrompt: "",
    kind: "video",
    engine: form.engine,
    upsample: form.upsample,
    styles: [],
  });

  function applyOrientation(mode: VideoOrientationMode) {
    const last = mode === "portrait" || mode === "landscape" ? mode : orientation.last;
    setOrientation({ mode, last });
    try {
      window.localStorage.setItem(VIDEO_ORIENTATION_STORAGE_KEY, mode);
      if (last) window.localStorage.setItem(VIDEO_ORIENTATION_LAST_KEY, last);
    } catch {
      /* tryb prywatny */
    }
  }

  function applyEngine(engine: VideoEngineId) {
    setStartError(null);
    if (engine === "wan") {
      patch({
        engine,
        fps: WAN_UI_LIMITS.defaultFps,
        durationSec: WAN_UI_LIMITS.defaultDurationSec,
        wanChunkMax: WAN_CHUNK_PREFERRED_FAST,
        postRife: false,
        postUpscale: false,
      });
    } else {
      patch({
        engine,
        fps: LTX_UI_LIMITS.defaultFps,
        durationSec: clampLtxDuration(form.durationSec),
        postRife: false,
        postUpscale: false,
      });
    }
  }

  /** Wgrywa znormalizowany plik na laptopa i ustawia go jako obraz startowy. */
  const uploadStart = useCallback(async (file: File, dims: Dims) => {
    setLocalPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setStart(await uploadStartImage(file, dims));
  }, []);

  const pickFile = useCallback(
    async (file: File | Blob | null | undefined, name?: string) => {
      if (!file) return;
      setStartError(null);
      setUploadBusy(true);
      setView("start");
      try {
        const raw =
          file instanceof File
            ? file
            : new File([file], name || "start.png", { type: file.type || "image/png" });
        // Obrót z EXIF, JPEG, najdłuższy bok do limitu; HEIC próbujemy odczytać.
        const normalized = await normalizeImageForUpload(raw);
        startFileRef.current = normalized.file;
        await uploadStart(normalized.file, {
          width: normalized.width,
          height: normalized.height,
        });
      } catch (err) {
        setLocalPreview(null);
        setStartError(
          err instanceof ImageNormalizeError || (err instanceof Error && err.message)
            ? (err as Error).message
            : START_IMAGE_ERROR
        );
      } finally {
        setUploadBusy(false);
      }
    },
    [uploadStart]
  );

  const pickFromUrl = useCallback(
    async (url: string, name: string) => {
      setStartError(null);
      setUploadBusy(true);
      setView("start");
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error("Nie udało się pobrać obrazu z galerii.");
        await pickFile(await res.blob(), name);
      } catch (err) {
        setStartError(err instanceof Error ? err.message : "Nie udało się pobrać obrazu z galerii.");
        setUploadBusy(false);
      }
    },
    [pickFile]
  );

  const generate = useCallback(
    (f: VideoForm, st: StartImage | null, o: Orientation, seedOverride?: number) => {
      const startName = st?.name.trim() ?? "";
      // LTX-2.5 bez obrazu robi film z samego opisu.
      if (!startName && f.engine === "wan") {
        setStartError("Wan 2.2 potrzebuje obrazu startowego. Dodaj obraz albo wybierz LTX-2.5.");
        setView("start");
        if (!isDesktop) fileRef.current?.closest("div")?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (!f.prompt.trim()) {
        setPromptError("Opisz, co ma się dziać w filmie.");
        promptRef.current?.focus();
        return;
      }
      setPromptError(null);
      const scenes = extraScenes(f).map((s) => s.trim());
      const empty = scenes.indexOf("");
      if (empty >= 0) {
        setSceneError(empty);
        if (!isDesktop) setSheetOpen(true);
        // Na telefonie pole pojawia się dopiero z otwartym arkuszem.
        window.setTimeout(() => sceneRefs[empty]?.current?.focus(), 50);
        return;
      }
      setSceneError(null);
      setStartError(null);

      const size = videoSizeForOrientation(
        f.engine,
        resolveVideoOrientation({
          mode: o.mode,
          width: st?.dims?.width,
          height: st?.dims?.height,
          lastExplicit: o.last,
        })
      );
      const wanPlan =
        f.engine === "wan"
          ? planWanVideo({
              width: size.width,
              height: size.height,
              fps: f.fps,
              durationSec: f.durationSec,
              maxPerChunk: f.wanChunkMax,
            })
          : null;
      const seed =
        seedOverride ?? (f.seedLocked && f.seed !== "" ? Math.min(Number(f.seed), 2_147_483_647) : -1);
      const durationSec = f.engine === "ltx" ? clampLtxDuration(f.durationSec) : f.durationSec;
      const fps = f.engine === "wan" ? snapWanFps(f.fps) : LTX_UI_LIMITS.defaultFps;

      const draft: Recipe = {
        aigenRecipe: 1,
        kind: "video",
        engine: f.engine,
        prompt: f.prompt,
        ...(scenes.length ? { scenes } : {}),
        width: size.width,
        height: size.height,
        seed: seed >= 0 ? seed : undefined,
        upsample: f.upsample,
        styles: [],
        durationSec,
        fps,
        orientation: o.mode,
        startImage: startName || undefined,
      };

      const base: Record<string, unknown> = {
        kind: "video",
        prompt: f.prompt,
        ...(scenes.length ? { scenes } : {}),
        width: size.width,
        height: size.height,
        seed,
        batch: 1,
        upsample: f.upsample,
        styles: [],
        orientation: o.mode,
      };

      const usePipeline =
        scenes.length > 0 ||
        (isChunkedVideoEngine(f.engine) &&
          (Boolean(wanPlan?.chunkPlan?.chunked) || f.postRife || f.postUpscale));

      setWatchRun(true);
      setComparing(false);
      void startJob(draft, async (clientId) => {
        // LTX ze scen oraz Wan dłuższy niż jeden odcinek albo z obróbką.
        if (usePipeline) {
          const res = await fetch("/api/video/pipeline", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ...base,
              clientId,
              durationSec,
              fps,
              ...(startName ? { startImage: startName } : {}),
              videoEngine: f.engine,
              postRife: f.postRife,
              postUpscale: f.postUpscale,
              maxPerChunk: f.wanChunkMax,
              ...(st?.source ? { startImageSource: st.source } : {}),
            }),
          });
          const data = await res.json();
          if (!data.ok) throw submitErrorFrom(data, res.status);
          const total = wanPlan?.chunkPlan?.chunkCount ?? 1 + scenes.length;
          return {
            promptId: typeof data.promptId === "string" ? data.promptId : null,
            pipelineId: data.pipelineId as string,
            recipe: (data.job?.recipe as Recipe | null | undefined) ?? draft,
            chunkInfo: (data.chunkInfo as ChunkInfo | undefined) ?? {
              index: 1,
              total,
              label: "",
            },
          };
        }

        const body: Record<string, unknown> = {
          ...base,
          clientId,
          durationSec,
          fps,
          videoEngine: f.engine,
          ...(startName ? { startImage: startName } : {}),
          ...(startName && st?.source ? { startImageSource: st.source } : {}),
        };
        const first = wanPlan?.chunkPlan?.chunks[0];
        if (first) {
          body.ltxChunkLength = first.length;
          body.ltxSaveTail = false;
          body.ltxChunkIndex = 0;
        }
        const res = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!data.ok) throw submitErrorFrom(data, res.status);
        return {
          promptId: data.promptId as string,
          nodesTotal: typeof data.nodesTotal === "number" ? data.nodesTotal : null,
          recipe: { ...draft, seed: typeof data.seed === "number" ? data.seed : draft.seed },
        };
      });
    },
    [startJob, isDesktop, sceneRefs]
  );

  // Przekazanie: „Zrób film” z obrazu albo ustawienia filmu z galerii.
  useEffect(() => {
    if (!bootStart && !bootRecipe) return;
    const timer = window.setTimeout(() => {
      if (!peekHandoff("start") && !peekHandoff("recipe", "video")) return;
      clearHandoff();
      if (bootStart) {
        void pickFromUrl(bootStart.url, bootStart.ref.filename);
        return;
      }
      if (bootRecipe && bootRecipe.mode !== "fill") {
        const same = bootRecipe.mode === "same";
        generate(
          formFromRecipe(bootRecipe.recipe, loadForm(), false),
          startFromName(bootRecipe.recipe.startImage),
          orientationFromRecipe(bootRecipe.recipe) ?? readOrientation(),
          same ? (bootRecipe.recipe.seed ?? -1) : -1
        );
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [bootStart, bootRecipe, pickFromUrl, generate]);

  // Powrót w trakcie: podejmij film, który laptop jeszcze liczy.
  const resumed = useRef(false);
  useEffect(() => {
    if (!recent.loaded || resumed.current) return;
    resumed.current = true;
    const job = recent.active.find((j) => j.recipe?.kind === "video");
    if (job && (job.status === "queued" || job.status === "running")) {
      adopt({ promptId: job.promptId, status: job.status, recipe: job.recipe });
    }
  }, [recent.loaded, recent.active, adopt]);

  const items = recent.items;
  const current = items.find((i) => i.id === selectedId) ?? items[0] ?? null;
  const compareItem =
    comparing && current
      ? (items.find((i) => i.id === compareId && i.id !== current.id) ??
        items[items.indexOf(current) + 1] ??
        items.find((i) => i.id !== current.id) ??
        null)
      : null;
  const showRun = run && watchRun ? run : null;
  const showStart = !showRun && (view === "start" || !current);
  const viewerIndex = viewerId ? items.findIndex((i) => i.id === viewerId) : -1;

  /** Wpisuje ustawienia filmu do formularza i zwraca to, co wpisał. */
  function applyRecipe(recipe: Recipe, lockSeed: boolean) {
    // Film z samego opisu nie ma obrazu: poprzedni nie może zostać w formularzu.
    const nextStart = startFromName(recipe.startImage);
    const nextOrientation = orientationFromRecipe(recipe) ?? orientation;
    const nextForm = formFromRecipe(recipe, form, lockSeed);
    setLocalPreview(null);
    setStart(nextStart);
    setOrientation(nextOrientation);
    setForm(nextForm);
    setViewerId(null);
    return { nextStart, nextOrientation, nextForm };
  }

  function runFromRecipe(recipe: Recipe, sameSeed: boolean) {
    if (recipe.film) return onFilm(recipe);
    const applied = applyRecipe(recipe, false);
    generate(
      applied.nextForm,
      applied.nextStart,
      applied.nextOrientation,
      sameSeed ? (recipe.seed ?? -1) : -1
    );
  }

  function fillFromRecipe(recipe: Recipe) {
    if (recipe.film) return onFilm(recipe);
    applyRecipe(recipe, true);
    setView("start");
    setPromptError(null);
    setSceneError(null);
    setNote(
      recipe.startImage
        ? "Wczytano opis, obraz startowy i ustawienia tego filmu."
        : "Wczytano opis i ustawienia tego filmu."
    );
    window.setTimeout(() => promptRef.current?.focus(), 50);
  }

  function clearStart() {
    startFileRef.current = null;
    setLocalPreview(null);
    setStartError(null);
    setStart(null);
  }

  function download(item: StudioItem) {
    downloadMedia(itemUrl(item), item.ref.filename).catch((err: Error) =>
      setRunError({ message: err.message })
    );
  }

  const outText = `${String(plan.effectiveDurationSec).replace(".", ",")} s`;
  const chunkCount = plan.chunkPlan?.chunkCount ?? 1;
  const timeNote =
    form.engine === "ltx"
      ? `z dźwiękiem, liczenie około ${String(ltxEstimateMinutes(plan.durationSec, plan.width, plan.height)).replace(".", ",")} min${chunkCount > 1 ? ` (${chunkCount} sceny, sklejane)` : ""}`
      : `bez dźwięku, około ${chunkCount * 2} min${chunkCount > 1 ? ` (${chunkCount} odcinki, sklejane)` : ""}`;

  const durationField = (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={`${uid}-dur`} className="label">
          Czas
        </label>
        <output htmlFor={`${uid}-dur`} className="tnum font-mono text-sm font-medium">
          {String(form.durationSec).replace(".", ",")} s
        </output>
      </div>
      <input
        id={`${uid}-dur`}
        type="range"
        min={1}
        max={limits.maxDurationSec}
        step={form.engine === "ltx" ? 1 : 0.5}
        value={form.durationSec}
        onChange={(e) => patch({ durationSec: clampDuration(form.engine, Number(e.target.value)) })}
        aria-describedby={`${uid}-dur-note`}
        className="mt-1 block h-11 w-full cursor-pointer"
      />
      <p id={`${uid}-dur-note`} className="text-xs text-ink-2">
        Wyjdzie {outText}, {timeNote}. Najdłużej {limits.maxDurationSec} s.
        {form.engine === "ltx" && chunkCount === 1
          ? ` Powyżej ${LTX_UI_LIMITS.singlePassSec} s film dzieli się na sceny.`
          : ""}
      </p>
      {plan.vramRisky ? (
        <p className="mt-1.5 rounded-lg bg-warn-bg px-3 py-2 text-xs text-warn">
          {form.engine === "wan"
            ? "Przy tych ustawieniach laptopowi może zabraknąć pamięci karty. Bezpieczniej: krótszy odcinek albo powiększenie 2× po zakończeniu."
            : `Powyżej ${LTX_UI_LIMITS.comfortDurationSec} s laptopowi może zabraknąć pamięci karty. Jeśli film się nie uda, skróć czas.`}
        </p>
      ) : null}
    </div>
  );

  const startPicker = (
    <StartImagePicker
      previewUrl={previewUrl}
      target={target}
      busy={uploadBusy}
      error={startError}
      note={start?.dims ? crop.note : null}
      compact={!isDesktop}
      optional={form.engine === "ltx"}
      onPickFile={(file) => void pickFile(file)}
      onOpenGallery={() => setGalleryOpen(true)}
      onShow={() => {
        setView("start");
        setWatchRun(false);
      }}
      onClear={clearStart}
      inputRef={fileRef}
    />
  );

  const advancedSummary = [
    form.seedLocked && form.seed ? `seed ${form.seed}` : null,
    form.engine === "ltx" && !upsampleActive ? "opis dosłownie" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const rest = (
    <>
      <div>
        <p className="label mb-1.5">Orientacja</p>
        <Segmented
          label="Orientacja"
          value={orientation.mode}
          onChange={applyOrientation}
          options={VIDEO_ORIENTATION_OPTIONS.map((o) => ({ id: o.id, label: o.label }))}
        />
        <p className="tnum mt-1.5 text-xs text-ink-2">
          {resolved === "portrait" ? "Pion" : "Poziom"} {target.width} × {target.height} px
          {orientation.mode === "auto"
            ? start?.dims
              ? " (dobrane do obrazu startowego)"
              : " (po dodaniu obrazu dobierze się do niego)"
            : ""}
        </p>
      </div>

      <div>
        <label htmlFor={`${uid}-engine`} className="label mb-1.5">
          Model
        </label>
        <select
          id={`${uid}-engine`}
          value={form.engine}
          onChange={(e) => applyEngine(e.target.value as VideoEngineId)}
          className="field min-h-11"
        >
          <option value="ltx">LTX-2.5</option>
          <option value="wan">Wan 2.2</option>
        </select>
        <p className="mt-1.5 text-xs text-ink-2">{ENGINE_NOTES[form.engine]}</p>
      </div>

      {form.engine === "wan" ? (
        <div className="space-y-1">
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={form.postRife}
              onChange={(e) => patch({ postRife: e.target.checked })}
            />
            Wygładź ruch do 24 klatek na sekundę
          </label>
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={form.postUpscale}
              onChange={(e) => patch({ postUpscale: e.target.checked })}
            />
            Powiększ film 2× po zakończeniu
          </label>
        </div>
      ) : null}

      <Disclosure
        title="Zaawansowane"
        summary={advancedSummary}
        open={advancedOpen}
        onToggle={setAdvancedOpen}
      >
        {form.engine === "ltx" ? (
          <label className="flex cursor-pointer items-start gap-2.5 py-1 text-sm">
            <input
              type="checkbox"
              checked={upsampleActive}
              disabled={isScript}
              onChange={(e) => patch({ upsample: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              Pozwól modelowi rozwinąć opis
              <span className="mt-0.5 block text-xs text-ink-2">
                {isScript
                  ? "Długi opis trafia do modelu dosłownie, bez przepisywania."
                  : "Dopisuje ruch, kamerę i dźwięk. Wyłącz, gdy ma być dosłownie."}
              </span>
            </span>
          </label>
        ) : (
          <>
            <div>
              <label htmlFor={`${uid}-fps`} className="label mb-1.5">
                Klatki na sekundę
              </label>
              <select
                id={`${uid}-fps`}
                value={snapWanFps(form.fps)}
                onChange={(e) => patch({ fps: Number(e.target.value) })}
                className="field min-h-11"
              >
                {WAN_FPS_OPTIONS.map((f) => (
                  <option key={f} value={f}>
                    {f === 16 ? "16 (zwykle najlepiej)" : "24 (więcej odcinków, wolniej)"}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={`${uid}-chunk`} className="label mb-1.5">
                Długość jednego odcinka
              </label>
              <select
                id={`${uid}-chunk`}
                value={form.wanChunkMax}
                onChange={(e) =>
                  patch({ wanChunkMax: Number(e.target.value) as WanChunkLengthOption })
                }
                className="field min-h-11"
              >
                {WAN_CHUNK_LENGTH_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n} klatek
                    {n === WAN_CHUNK_PREFERRED_FAST
                      ? " (zalecane)"
                      : n === WAN_CHUNK_QUALITY_720
                        ? " (bezpieczniej dla pamięci)"
                        : n === WAN_CHUNK_SMOKE
                          ? " (szybka próba)"
                          : ""}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-xs text-ink-2">
                Dłuższe odcinki to mniej sklejeń i równiejsze kolory.
              </p>
            </div>
          </>
        )}

        <div>
          <p className="label mb-1.5">Losowość (seed)</p>
          <Segmented
            label="Losowość"
            value={form.seedLocked ? "fixed" : "random"}
            onChange={(mode) =>
              patch({
                seedLocked: mode === "fixed",
                seed:
                  mode === "fixed" && form.seed === ""
                    ? String(current?.recipe?.seed ?? Math.floor(Math.random() * 2_147_483_647))
                    : form.seed,
              })
            }
            options={[
              { id: "random", label: "Za każdym razem inny" },
              { id: "fixed", label: "Stały" },
            ]}
          />
          {form.seedLocked ? (
            <div className="mt-1.5 flex gap-1.5">
              <NumberInput
                value={form.seed}
                onChange={(seed) => patch({ seed })}
                aria-label="Seed"
                placeholder="np. 12345"
              />
              <button
                type="button"
                className="btn btn-icon shrink-0"
                aria-label="Wylosuj nowy seed"
                title="Wylosuj nowy seed"
                onClick={() => patch({ seed: String(Math.floor(Math.random() * 2_147_483_647)) })}
              >
                <IconDice />
              </button>
            </div>
          ) : null}
        </div>

        <div>
          <label htmlFor={`${uid}-name`} className="label mb-1.5">
            Nazwa pliku startowego
          </label>
          <input
            id={`${uid}-name`}
            type="text"
            value={start?.name ?? ""}
            onChange={(e) => {
              startFileRef.current = null;
              setLocalPreview(null);
              setStartError(null);
              setStart(e.target.value ? { name: e.target.value, source: null, dims: null } : null);
            }}
            placeholder="np. start.png"
            autoComplete="off"
            spellCheck={false}
            className="field"
          />
          <p className="mt-1.5 text-xs text-ink-2">
            Wypełnia się sama po wybraniu obrazu. Wpisz ręcznie tylko dla pliku, który już jest na
            laptopie.
          </p>
        </div>
      </Disclosure>
    </>
  );

  // Oba modele wideo liczą z CFG 1, więc lista wykluczeń by na nie nie działała.
  const promptHint = (
    <p className="mt-1.5 text-xs text-ink-2">
      Pisz, co ma być: „kamera nieruchoma” zamiast „bez ruchu kamery”.
    </p>
  );

  const promptField = (
    <PromptField
      value={form.prompt}
      onChange={(prompt) => {
        patch({ prompt });
        if (promptError) setPromptError(null);
      }}
      onSubmit={() => {
        // W trakcie wgrywania film poszedłby bez obrazu.
        if (!uploadBusy) generate(form, start, orientation);
      }}
      label={sceneTimes.length > 1 ? sceneLabel(0) : start ? "Opis ruchu" : "Opis filmu"}
      placeholder={
        sceneTimes.length > 1 && !isDesktop
          ? `${sceneLabel(0)}: co widać i co się dzieje…`
          : start
          ? "Co ma się dziać: ruch, kamera, dźwięk…"
          : "Co widać i co się dzieje: scena, ruch, kamera, dźwięk…"
      }
      compact={!isDesktop}
      error={promptError}
      inputRef={promptRef}
    >
      {preview.warnings.length > 0 ? (
        <p className="mt-1.5 text-xs text-warn" role="status">
          {preview.warnings.join(" ")}
        </p>
      ) : null}
      {cuts > 0 && form.engine === "ltx" ? (
        <div className="mt-1.5 rounded-lg bg-surface px-3 py-2 text-sm">
          <p>
            Liczba ujęć w tym opisie: {cuts + 1}. Policzone osobno lepiej trzymają pozy i twarze.
          </p>
          <button
            type="button"
            className="btn mt-1.5"
            onClick={() => onSplit({ text: form.prompt, durationSec: form.durationSec, orientation: resolved })}
          >
            Podziel na ujęcia
          </button>
        </div>
      ) : null}
      {isDesktop ? (
        <>
          {promptHint}
          <ModelPromptPreview text={preview.text} busy={preview.busy} willExpand={upsampleActive} />
        </>
      ) : null}
    </PromptField>
  );

  const sceneFields = scenes.map((value, i) => (
    <PromptField
      key={i}
      value={value}
      onChange={(text) => {
        const next = [0, 1].map((k) => form.scenes[k] ?? "");
        next[i] = text;
        patch({ scenes: next });
        if (sceneError === i) setSceneError(null);
      }}
      onSubmit={() => {
        if (!uploadBusy) generate(form, start, orientation);
      }}
      label={sceneLabel(i + 1)}
      placeholder="Co dzieje się dalej? Nazwij postać tak samo jak wcześniej."
      error={sceneError === i ? `Opisz scenę ${i + 2}.` : null}
      inputRef={sceneRefs[i]}
    />
  ));
  const sceneBlock =
    sceneFields.length > 0 ? (
      <>
        {sceneFields}
        <p className="text-xs text-ink-2">
          Każda scena zaczyna się od ostatniej sekundy poprzedniej: przejmuje ruch, wygląd i muzykę.
        </p>
      </>
    ) : null;

  const imageRatio = start?.dims ? start.dims.width / start.dims.height : target.width / target.height;

  const startView = previewUrl ? (
    <figure className="flex h-full w-full flex-col items-center justify-center gap-2">
      <div className="flex min-h-0 w-full flex-1 items-center justify-center lg:[container-type:size]">
        <CropFrame
          src={previewUrl}
          dims={start?.dims ?? null}
          target={target}
          onDims={(dims) => setStart((s) => (s && !s.dims ? { ...s, dims } : s))}
          style={fitStyle(imageRatio)}
          className="fit-frame rounded-sm"
        />
      </div>
      <figcaption className="text-center text-xs text-ink-2">
        {uploadBusy ? "Wgrywam obraz…" : crop.note}
      </figcaption>
    </figure>
  ) : (
    <div
      className={`fit-frame flex flex-col items-center justify-center gap-3 rounded-sm border border-dashed bg-surface px-6 text-center ${
        dragOver ? "border-ink" : startError ? "border-danger" : "border-line-strong"
      }`}
      style={fitStyle(target.width / target.height)}
    >
      <p className="max-w-xs text-sm text-ink-2">
        {uploadBusy
          ? "Wgrywam obraz…"
          : form.engine === "ltx"
            ? "Opisz film i kliknij „Generuj film”. Jeśli ma się zacząć od konkretnego obrazu, upuść go tutaj albo wybierz."
            : "Film zaczyna się od obrazu. Upuść go tutaj albo wybierz."}
      </p>
      {startError ? (
        <p className="max-w-xs text-sm text-danger">{startError}</p>
      ) : null}
      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" className="btn" onClick={() => fileRef.current?.click()} disabled={uploadBusy}>
          Wybierz plik
        </button>
        <button type="button" className="btn" onClick={() => setGalleryOpen(true)} disabled={uploadBusy}>
          Z galerii
        </button>
      </div>
    </div>
  );

  const stage = (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onDragOver={(e) => {
        if (!showStart) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        if (!showStart) return;
        e.preventDefault();
        setDragOver(false);
        void pickFile(e.dataTransfer.files?.[0]);
      }}
    >
      {isDesktop ? null : <div className="px-3 pt-3">{modeSwitch}</div>}
      <Stage
        kind="video"
        run={showRun}
        view={runner.view}
        elapsedMs={runner.elapsedMs}
        item={current}
        compare={compareItem}
        onEndCompare={() => setComparing(false)}
        onOpen={(item) => setViewerId(item.id)}
        ratio={
          showRun?.recipe?.width && showRun.recipe.height
            ? showRun.recipe.width / showRun.recipe.height
            : target.width / target.height
        }
        empty={null}
        custom={showStart ? startView : undefined}
        runBackdrop={
          previewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={previewUrl}
              alt=""
              className="absolute inset-0 h-full w-full object-cover opacity-40"
            />
          ) : undefined
        }
      />
      {current && !showRun && !showStart ? (
        <ResultBar
          item={current}
          busy={busy}
          comparing={comparing}
          canCompare={items.length > 1}
          lockedSeed={null}
          actions={{
            onVariant: (item) => item.recipe && runFromRecipe(item.recipe, false),
            onRepeat: (item) => item.recipe && runFromRecipe(item.recipe, true),
            onUse: (item) => item.recipe && fillFromRecipe(item.recipe),
            onDownload: download,
            onCompare: () => {
              setComparing((v) => !v);
              setCompareId(null);
            },
            onOpen: (item) => setViewerId(item.id),
          }}
        />
      ) : null}
      <Filmstrip
        items={items}
        selectedId={showStart ? null : (current?.id ?? null)}
        compareId={compareItem?.id ?? null}
        comparing={comparing && !showRun && !showStart}
        pending={busy}
        pendingActive={Boolean(showRun)}
        onPending={() => setWatchRun(true)}
        onSelect={(item) => {
          if (comparing && !showRun && !showStart && current && item.id !== current.id) {
            setCompareId(item.id);
          } else {
            setSelectedId(item.id);
            setView("result");
            setWatchRun(false);
          }
        }}
      />
    </div>
  );

  const summary = `${resolved === "portrait" ? "Pion" : "Poziom"} · ${String(form.durationSec).replace(".", ",")} s${
    form.seedLocked && form.seed ? " · stały seed" : ""
  }`;

  return (
    <>
      <StudioFrame
        isDesktop={isDesktop}
        title="Nowy film"
        panel={
          <>
            {modeSwitch}
            {startPicker}
            {promptField}
            {sceneBlock}
            {durationField}
            {rest}
          </>
        }
        runBar={
          <RunBar
            runner={runner}
            kind="video"
            label="Generuj film"
            onGenerate={() => generate(form, start, orientation)}
            disabled={uploadBusy}
            disabledReason="Poczekaj, aż obraz startowy się wgra."
            showShortcut
            leading={
              isDesktop || busy ? null : (
                <button
                  type="button"
                  onClick={() => setSheetOpen(true)}
                  className="btn min-h-12 min-w-0 shrink justify-start px-3"
                  aria-label={`Ustawienia: ${summary}`}
                >
                  <IconSliders className="shrink-0" />
                  <span className="truncate text-xs">{summary}</span>
                </button>
              )
            }
          />
        }
        stage={stage}
        mobileDock={
          <>
            {startPicker}
            {promptField}
          </>
        }
        sheet={
          <>
            {durationField}
            {sceneBlock}
            {rest}
            {promptHint}
            <ModelPromptPreview text={preview.text} busy={preview.busy} willExpand={upsampleActive} />
          </>
        }
        sheetTitle="Ustawienia filmu"
        sheetOpen={sheetOpen && !isDesktop}
        onSheetClose={() => setSheetOpen(false)}
      />
      <GalleryPicker
        open={galleryOpen}
        onClose={() => setGalleryOpen(false)}
        onPick={(item: GalleryItem) => {
          setGalleryOpen(false);
          void pickFromUrl(item.url, item.name || "start.png");
        }}
      />
      <Viewer
        items={items}
        index={viewerIndex >= 0 ? viewerIndex : null}
        onIndex={(i) => setViewerId(items[i]?.id ?? null)}
        onClose={() => setViewerId(null)}
        busy={busy}
        actions={{
          onVariant: (_item, recipe) => runFromRecipe(recipe, false),
          onRepeat: (_item, recipe) => runFromRecipe(recipe, true),
          onUse: (_item, recipe) => fillFromRecipe(recipe),
          onDownload: download,
        }}
      />
    </>
  );
}
