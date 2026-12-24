"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { JobProgress } from "@/lib/studio/comfy-client";
import { shouldFreeBeforeJob, writeLastEngineFamily } from "@/lib/studio/last-engine";
import { jobTiming, laptopStart } from "@/lib/studio/job-timing";
import { timelineView, type LiveJob, type TimelineView } from "@/lib/studio/timeline";
import type { Recipe } from "@/lib/studio/types";
import { clearJobMarker, readJobMarker, writeJobMarker } from "../job-marker";
import { readJson, writeJson } from "../ui/client";
import { formatDuration, formatExact, saveTiming, toStudioItem, type MediaRef, type StudioItem } from "./media";
import { useLiveJob } from "./use-live-job";

/** Wan 2.2: około 2 minut na odcinek, długi film z obróbką trwa długo. */
const POLL_INTERVAL_MS = 2_000;
const POLL_MAX_MS = 90 * 60 * 1_000;
const PIPELINE_STORAGE_KEY = "aigen.videoPipeline";
/** Po restarcie panelu stan długiego filmu bywa chwilę niedostępny. */
const PIPELINE_MISS_MAX = 10;
const UNKNOWN_MAX = 10;

export type ErrorDetail = {
  message: string;
  hint?: string;
  linkHref?: string;
  linkLabel?: string;
  details?: string;
};

export type ChunkInfo = { index: number; total: number; label: string; /** Zamiast „Odcinek”. */ noun?: string };

export type Run = {
  status: "submitting" | "queued" | "running";
  promptId: string | null;
  pipelineId: string | null;
  progress: JobProgress | null;
  startedAt: number;
  /** Czy startedAt to prawdziwe kliknięcie, a nie chwila powrotu do zadania. */
  startKnown: boolean;
  chunkInfo: ChunkInfo | null;
  recipe: Recipe | null;
  cancelling: boolean;
  /** Gotowy opis tego, co się dzieje (zadania bez etapów z ComfyUI). */
  label?: string;
};

export type Submitted = {
  promptId: string | null;
  pipelineId?: string | null;
  recipe?: Recipe | null;
  nodesTotal?: number | null;
  chunkInfo?: ChunkInfo | null;
};

export type Finished = {
  items: StudioItem[];
  recipe: Recipe | null;
  /** Te same ustawienia i seed: laptop oddał ten sam plik. */
  reused: boolean;
};

export class SubmitError extends Error {
  detail: ErrorDetail;
  constructor(detail: ErrorDetail) {
    super(detail.message);
    this.detail = detail;
  }
}

type GenerateErrorPayload = {
  error?: string;
  errorDetail?: ErrorDetail & { nodeErrors?: unknown };
  nodeErrors?: unknown;
};

/** Odpowiedź z /api/generate albo /api/video/pipeline z ok=false → komunikat dla człowieka. */
export function submitErrorFrom(data: GenerateErrorPayload, status?: number): SubmitError {
  const detail = data.errorDetail;
  const nodeErrors = data.nodeErrors ?? detail?.nodeErrors;
  const offline = status === 503;
  return new SubmitError({
    message: offline
      ? "Laptop nie odpowiada."
      : (detail?.message ?? data.error ?? "Nie udało się uruchomić generowania."),
    hint: offline
      ? "Sprawdź, czy jest włączony i nie śpi, a potem spróbuj ponownie."
      : detail?.hint,
    linkHref: detail?.linkHref,
    linkLabel: detail?.linkLabel,
    details:
      detail?.details ||
      (nodeErrors && Object.keys(nodeErrors as object).length > 0
        ? typeof nodeErrors === "string"
          ? nodeErrors
          : JSON.stringify(nodeErrors, null, 2)
        : undefined),
  });
}

function queuedProgress(nodesTotal?: number | null): JobProgress {
  return {
    percent: null,
    stage: "queued",
    step: null,
    stepMax: null,
    phase: "",
    queuePending: 0,
    queueAhead: null,
    queueRunning: false,
    currentNodeId: null,
    currentNodeType: null,
    nodesDone: null,
    nodesTotal: nodesTotal ?? null,
    executionStartMs: Date.now(),
    errorMessage: null,
    errorHint: null,
    errorLinkHref: null,
    errorLinkLabel: null,
  };
}

type JobPayload = {
  status: string;
  outputs?: MediaRef[];
  texts?: string[];
  progress?: JobProgress;
  cancelled?: boolean;
  reused?: boolean;
  promptId?: string;
  recipe?: Recipe | null;
};

function outputsToItems(
  outputs: MediaRef[] | undefined,
  recipe: Recipe | null,
  expandedPrompt: string | null
): StudioItem[] {
  const all = outputs ?? [];
  const saved = all.filter((o) => (o.type || "output") === "output");
  return (saved.length > 0 ? saved : all)
    .map((o) => toStudioItem(o, recipe, { expandedPrompt, finishedAt: Date.now() }))
    .filter((item): item is StudioItem => item !== null);
}

function readStoredPipeline(): { pipelineId: string; startedAt?: number } | null {
  const stored = readJson<{ pipelineId?: string; savedAt?: number; startedAt?: number }>(PIPELINE_STORAGE_KEY);
  if (!stored?.pipelineId) return null;
  if (stored.savedAt && Date.now() - stored.savedAt > POLL_MAX_MS) {
    writeJson(PIPELINE_STORAGE_KEY, null);
    return null;
  }
  return { pipelineId: stored.pipelineId, startedAt: stored.startedAt };
}

/** Zwalnia pamięć laptopa przy przejściu obraz ↔ wideo (modele nie mieszczą się naraz). */
export async function freeOnFamilySwitch(
  kind: "image" | "video",
  say: (note: string | null) => void
): Promise<void> {
  if (!shouldFreeBeforeJob(kind)) return;
  say(
    kind === "image"
      ? "Robię miejsce w pamięci po filmie…"
      : "Robię miejsce w pamięci po obrazach…"
  );
  try {
    await fetch("/api/comfy/free", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ unload_models: true, free_memory: true }),
    });
  } catch {
    /* generowanie i tak spróbuje ruszyć */
  }
  say(null);
}

export function useJobRunner({
  kind,
  onFinished,
}: {
  kind: "image" | "video";
  onFinished: (finished: Finished) => void;
}) {
  const [run, setRun] = useState<Run | null>(() => {
    // Długi film Wan: po odświeżeniu wracamy do niego po zapisanym identyfikatorze.
    const stored = kind === "video" ? readStoredPipeline() : null;
    return stored
      ? {
          status: "running",
          promptId: null,
          pipelineId: stored.pipelineId,
          progress: null,
          startedAt: stored.startedAt ?? Date.now(),
          startKnown: stored.startedAt !== undefined,
          chunkInfo: null,
          recipe: null,
          cancelling: false,
        }
      : null;
  });
  const [error, setError] = useState<ErrorDetail | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const busyRef = useRef(run !== null);
  const cancelRef = useRef(false);
  const runRef = useRef(run);
  const finishedRef = useRef(onFinished);
  useEffect(() => {
    runRef.current = run;
    finishedRef.current = onFinished;
  });

  const promptId = run?.promptId ?? null;
  const pipelineId = run?.pipelineId ?? null;

  const { live, open: openLive, close: closeLive, resume: resumeLive } = useLiveJob(promptId, run !== null);

  /** Ostatni stan każdego zadania tego uruchomienia (odcinki, sceny) i start pierwszego. */
  const jobsRef = useRef(new Map<string, LiveJob>());
  const laptopAtRef = useRef<number | null>(null);
  useEffect(() => {
    if (!live?.state) return;
    if (jobsRef.current.size === 0) laptopAtRef.current = laptopStart(live);
    jobsRef.current.set(live.promptId, live);
  }, [live]);

  const end = useCallback((id?: string | null) => {
    closeLive();
    busyRef.current = false;
    cancelRef.current = false;
    clearJobMarker(id);
    setRun(null);
    setWarning(null);
  }, [closeLive]);

  /** Oddaje gotowe pliki stronie; pusty wynik i powtórkę z pamięci opisuje słowami. */
  const deliver = useCallback(
    (all: StudioItem[], recipe: Recipe | null, reused: boolean | undefined, ran: Run | null) => {
      const items = all.filter((item) => item.kind === kind);
      const what = kind === "video" ? "film" : "obraz";
      if (items.length === 0) {
        setError({
          message: `Laptop skończył, ale nie oddał ${kind === "video" ? "filmu" : "obrazu"}.`,
          hint: "Zajrzyj do Galerii albo spróbuj jeszcze raz.",
        });
        return;
      }
      if (reused) {
        setNote(
          `Ten sam opis, ustawienia i seed: wyszedł ten sam ${what}, nowego pliku nie ma. Zmień opis albo kliknij Wariant.`
        );
      } else {
        const timing = jobTiming(
          [...jobsRef.current.values()],
          ran?.chunkInfo?.total ?? 1,
          ran?.startKnown ? ran.startedAt : null,
          laptopAtRef.current,
          Date.now()
        );
        if (timing) saveTiming(items.map((i) => i.ref), timing);
        setNote(timing?.totalMs != null ? `Gotowe w ${formatExact(timing.totalMs)}.` : "Gotowe.");
      }
      finishedRef.current({ items, recipe, reused: Boolean(reused) });
    },
    [kind]
  );

  // ——— Pojedyncze zadanie (obraz, LTX-2.5, Wan w jednym odcinku) ———
  useEffect(() => {
    if (!promptId || pipelineId) return;
    let cancelled = false;
    let timer = 0;
    let errors = 0;
    let unknowns = 0;
    const started = Date.now();

    const again = (ms: number) => {
      if (!cancelled) timer = window.setTimeout(tick, ms);
    };

    const tick = async () => {
      if (cancelled) return;
      if (Date.now() - started > POLL_MAX_MS) {
        end(promptId);
        setError({
          message: "To trwa zbyt długo, przestałem czekać.",
          hint: "Jeśli laptop skończył, wynik znajdziesz w Galerii.",
        });
        return;
      }
      try {
        const res = await fetch(`/api/jobs/${encodeURIComponent(promptId)}`);
        const data = (await res.json()) as { ok?: boolean; job?: JobPayload };
        if (cancelled) return;
        if (!data.ok || !data.job) {
          errors += 1;
          setWarning("Laptop chwilowo nie odpowiada. Próbuję dalej…");
          again(Math.min(15_000, POLL_INTERVAL_MS * errors));
          return;
        }
        errors = 0;
        setWarning(null);
        const job = data.job;

        if (job.status === "completed") {
          const recipe = runRef.current?.recipe ?? null;
          const ran = runRef.current;
          end(promptId);
          deliver(outputsToItems(job.outputs, recipe, job.texts?.[0] ?? null), recipe, job.reused, ran);
          return;
        }
        if (job.status === "failed") {
          const wasCancel = job.cancelled || cancelRef.current;
          end(promptId);
          if (wasCancel) setNote("Anulowano.");
          else
            setError({
              message: job.progress?.errorMessage ?? "Generowanie nie powiodło się.",
              hint: job.progress?.errorHint ?? undefined,
              linkHref: job.progress?.errorLinkHref ?? undefined,
              linkLabel: job.progress?.errorLinkLabel ?? undefined,
            });
          return;
        }
        if (job.status === "unknown") {
          unknowns += 1;
          if (cancelRef.current) {
            end(promptId);
            setNote("Anulowano.");
            return;
          }
          if (unknowns >= UNKNOWN_MAX) {
            end(promptId);
            setError({
              message: "Laptop nie ma już tego zadania.",
              hint: "Mógł się uruchomić ponownie. Kliknij Generuj jeszcze raz.",
            });
            return;
          }
        } else {
          unknowns = 0;
          setRun((prev) =>
            prev && prev.promptId === promptId
              ? {
                  ...prev,
                  status: job.status === "running" ? "running" : "queued",
                  progress: job.progress ?? prev.progress,
                }
              : prev
          );
        }
        again(POLL_INTERVAL_MS);
      } catch {
        if (cancelled) return;
        errors += 1;
        // Chwilowy brak sieci nie może przerwać czekania na wynik.
        setWarning("Brak połączenia. Próbuję dalej, wynik nie przepadnie…");
        again(Math.min(20_000, POLL_INTERVAL_MS * (1 + errors)));
      }
    };
    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [promptId, pipelineId, end, deliver]);

  // ——— Długi film (Wan w odcinkach, LTX ze scen): przeglądarka tylko śledzi ———
  useEffect(() => {
    if (!pipelineId) return;
    let cancelled = false;
    let timer = 0;
    let errors = 0;
    let misses = 0;
    const started = Date.now();

    writeJson(PIPELINE_STORAGE_KEY, {
      pipelineId,
      savedAt: Date.now(),
      startedAt: runRef.current?.startKnown ? runRef.current.startedAt : undefined,
    });
    const forget = () => writeJson(PIPELINE_STORAGE_KEY, null);

    const again = (ms: number) => {
      if (!cancelled) timer = window.setTimeout(tick, ms);
    };

    const tick = async () => {
      if (cancelled) return;
      if (Date.now() - started > POLL_MAX_MS) {
        end();
        setError({
          message: "To trwa zbyt długo, przestałem czekać.",
          hint: "Laptop mógł dokończyć film w tle. Zajrzyj do Galerii.",
        });
        return;
      }
      try {
        const res = await fetch(`/api/video/pipeline/${encodeURIComponent(pipelineId)}`);
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          code?: string;
          job?: JobPayload;
          chunkInfo?: ChunkInfo;
        };
        if (cancelled) return;

        if (!data.ok || !data.job) {
          errors += 1;
          const miss =
            res.status === 404 ||
            data.code === "PIPELINE_REHYDRATING" ||
            (typeof data.error === "string" &&
              /nie znaleziony|niedostępny|odzysk/i.test(data.error));
          if (miss) {
            misses += 1;
            if (misses >= PIPELINE_MISS_MAX) {
              forget();
              end();
              setError({
                message: "Nie udało się wrócić do tego filmu.",
                hint: "Gotowe odcinki mogą być w Galerii. Jeśli filmu tam nie ma, uruchom go jeszcze raz.",
              });
              return;
            }
            setWarning("Wracam do trwającego filmu…");
          } else {
            setWarning("Laptop chwilowo nie odpowiada. Próbuję dalej…");
          }
          again(Math.min(15_000, POLL_INTERVAL_MS * Math.max(1, misses || errors)));
          return;
        }

        errors = 0;
        misses = 0;
        setWarning(null);
        const job = data.job;

        if (job.status === "completed") {
          const recipe = runRef.current?.recipe ?? job.recipe ?? null;
          const ran = runRef.current;
          forget();
          end(runRef.current?.promptId);
          deliver(outputsToItems(job.outputs, recipe, null), recipe, false, ran);
          return;
        }
        if (job.status === "failed") {
          const wasCancel = cancelRef.current;
          forget();
          end(runRef.current?.promptId);
          if (wasCancel) setNote("Anulowano.");
          else
            setError({
              message: job.progress?.errorMessage ?? data.error ?? "Film się nie udał.",
              hint: job.progress?.errorHint ?? undefined,
            });
          return;
        }
        setRun((prev) =>
          prev && prev.pipelineId === pipelineId
            ? {
                ...prev,
                status: job.status === "running" ? "running" : prev.status,
                promptId: job.promptId ?? prev.promptId,
                progress: job.progress ?? prev.progress,
                chunkInfo: data.chunkInfo ?? prev.chunkInfo,
              }
            : prev
        );
        again(POLL_INTERVAL_MS);
      } catch {
        if (cancelled) return;
        errors += 1;
        setWarning("Brak połączenia. Laptop liczy dalej, próbuję wrócić…");
        again(Math.min(20_000, POLL_INTERVAL_MS * (1 + errors)));
      }
    };
    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [pipelineId, end, deliver]);

  const active = run !== null;
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [active]);

  const postCancel = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(id)}/cancel`, { method: "POST" });
      const data = (await res.json()) as { ok?: boolean };
      if (!data.ok) throw new Error("cancel");
    } catch {
      cancelRef.current = false;
      setRun((prev) => (prev ? { ...prev, cancelling: false } : prev));
      setWarning("Nie udało się anulować. Spróbuj jeszcze raz.");
    }
  }, []);

  /** Uruchamia zadanie. Gdy inne trwa, nic nie robi: nie da się go przypadkiem zgubić. */
  const start = useCallback(
    async (draft: Recipe | null, submit: (clientId: string) => Promise<Submitted>) => {
      if (busyRef.current) return;
      busyRef.current = true;
      cancelRef.current = false;
      setError(null);
      setWarning(null);
      setNote(null);
      jobsRef.current.clear();
      laptopAtRef.current = null;
      const clickedAt = Date.now();
      setNow(clickedAt);
      setRun({
        status: "submitting",
        promptId: null,
        pipelineId: null,
        progress: null,
        startedAt: clickedAt,
        startKnown: true,
        chunkInfo: null,
        recipe: draft,
        cancelling: false,
      });
      try {
        await freeOnFamilySwitch(kind, setNote);
        const sent = await submit(await openLive());
        writeLastEngineFamily(kind);
        if (sent.promptId) {
          writeJobMarker({ kind, promptId: sent.promptId, startedAt: clickedAt });
        }
        setRun((prev) =>
          prev
            ? {
                ...prev,
                status: "queued",
                promptId: sent.promptId,
                pipelineId: sent.pipelineId ?? null,
                recipe: sent.recipe ?? prev.recipe,
                chunkInfo: sent.chunkInfo ?? null,
                progress: queuedProgress(sent.nodesTotal),
              }
            : prev
        );
        if (cancelRef.current && sent.promptId) void postCancel(sent.promptId);
      } catch (err) {
        end();
        setNote(null);
        setError(
          err instanceof SubmitError
            ? err.detail
            : {
                message: "Brak połączenia z panelem.",
                hint: "Sprawdź internet i spróbuj ponownie.",
              }
        );
      }
    },
    [kind, end, postCancel, openLive]
  );

  /** Podejmuje zadanie, które już trwa na laptopie (powrót na stronę, odświeżenie). */
  const adopt = useCallback(
    (job: { promptId: string; status: "queued" | "running"; recipe: Recipe | null }) => {
      if (busyRef.current) return;
      busyRef.current = true;
      cancelRef.current = false;
      // Czas liczymy od prawdziwego startu, jeśli ta przeglądarka go pamięta.
      resumeLive(job.promptId);
      const marker = readJobMarker();
      const startKnown = marker?.promptId === job.promptId && !marker.guessed;
      const startedAt = startKnown ? marker!.startedAt : Date.now();
      jobsRef.current.clear();
      laptopAtRef.current = null;
      setNow(Date.now());
      setRun({
        status: job.status,
        promptId: job.promptId,
        pipelineId: null,
        progress: null,
        startedAt,
        startKnown,
        chunkInfo: null,
        recipe: job.recipe,
        cancelling: false,
      });
      // Bez znanego początku nie udajemy go po następnym odświeżeniu.
      if (!startKnown) writeJobMarker({ kind, promptId: job.promptId, startedAt, guessed: true });
    },
    [kind, resumeLive]
  );

  const cancel = useCallback(() => {
    const current = runRef.current;
    if (!current || cancelRef.current) return;
    cancelRef.current = true;
    setRun((prev) => (prev ? { ...prev, cancelling: true } : prev));
    if (current.promptId) void postCancel(current.promptId);
  }, [postCancel]);

  const view = run && live ? wholeFilm(timelineView(live, now), run.chunkInfo) : null;

  return {
    run,
    /** Etapy, procent i czas z prawdziwych zdarzeń; null, dopóki ich nie ma. */
    view,
    elapsedMs: run ? Math.max(0, now - run.startedAt) : 0,
    error,
    setError,
    warning,
    note,
    setNote,
    start,
    adopt,
    cancel,
  };
}

export type JobRunner = ReturnType<typeof useJobRunner>;
/** Tyle potrzebuje pasek z przyciskiem i postępem. */
export type BarRunner = Pick<
  JobRunner,
  "run" | "view" | "elapsedMs" | "error" | "setError" | "warning" | "note"
> & {
  /** null: tego etapu nie da się przerwać. */
  cancel: (() => void) | null;
};

/** Długi film: procent i czas całości, a nie samego odcinka. */
function wholeFilm(view: TimelineView, chunk: ChunkInfo | null): TimelineView {
  if (!chunk || chunk.total <= 1) return view;
  const { index, total } = chunk;
  return {
    ...view,
    percent:
      view.percent === null ? null : Math.min(99, Math.floor(((index - 1 + view.percent / 100) / total) * 100)),
    remainingMs:
      view.remainingMs === null || view.totalMs === null
        ? null
        : view.remainingMs + (total - index) * view.totalMs,
  };
}

/** Bieżący etap słowami, bez nazw technicznych. */
export function phaseLabel(run: Run, view: TimelineView | null): string {
  if (run.cancelling) return "Anuluję…";
  if (run.status === "submitting") return "Wysyłam do laptopa…";
  if (run.label) return run.label;
  const p = run.progress;
  const chunk =
    run.chunkInfo && run.chunkInfo.total > 1
      ? `${run.chunkInfo.noun ?? "Odcinek"} ${run.chunkInfo.index} z ${run.chunkInfo.total} · `
      : "";
  const active = view?.active;
  if (active) {
    return `${chunk}${active.label}${active.stepMax ? ` · krok ${active.step} z ${active.stepMax}` : ""}`;
  }
  if (view?.percent === 100) return "Odbieram plik";
  const next = view?.stages.find((s) => s.status === "todo");
  if (next && view?.started) return `${chunk}${next.label}`;
  if (view?.started && !next) return `${chunk}gotowy`;
  switch (p?.stage) {
    case "queued":
      return p.queueAhead ? `Czeka w kolejce, wcześniej: ${p.queueAhead}` : "Zaraz zaczynam";
    case "stitch":
      return "Sklejam odcinki";
    case "rife":
      return "Wygładzam ruch";
    case "upscale":
      return "Powiększam film";
    default:
      return run.status === "queued" ? "Zaraz zaczynam" : `${chunk}Laptop liczy, czekam na szczegóły`;
  }
}

/** „zostało ok. 0:24” albo powód, dla którego nie da się tego powiedzieć. */
export function remainingLabel(view: TimelineView | null): string | null {
  if (!view?.started || view.percent === 100) return null;
  if (view.late) return "trwa dłużej niż zwykle";
  if (view.remainingMs === null) return "czas poznam po pierwszym takim zadaniu";
  return `zostało ok. ${formatDuration(view.remainingMs)}`;
}
