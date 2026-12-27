"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { JobProgress } from "@/lib/studio/comfy-client";
import { writeLastEngineFamily } from "@/lib/studio/last-engine";
import { SHOT_LIMITS } from "@/lib/studio/shot-film";
import { timelineView, type TimelineView } from "@/lib/studio/timeline";
import { clearJobMarker, writeJobMarker } from "../job-marker";
import type { MediaRef } from "./media";
import {
  loadProject,
  pickedTake,
  saveProject,
  sceneOf,
  shotText,
  takeKey,
  takesOf,
  type Shot,
  type ShotProject,
  type Take,
} from "./shot-project";
import {
  SubmitError,
  freeOnFamilySwitch,
  submitErrorFrom,
  type BarRunner,
  type ErrorDetail,
  type Run,
} from "./use-job-runner";
import { useLiveJob } from "./use-live-job";

const POLL_MS = 2_000;
/** Po restarcie ComfyUI zadań nie ma już ani w kolejce, ani w historii. */
const UNKNOWN_MAX = 5;

type Update = (change: (project: ShotProject) => ShotProject) => void;
type JobPayload = { status: string; outputs?: MediaRef[]; progress?: JobProgress; cancelled?: boolean };

const offline: ErrorDetail = {
  message: "Brak połączenia z panelem.",
  hint: "Sprawdź internet i spróbuj ponownie.",
};

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!data.ok) throw submitErrorFrom(data, res.status);
  return data as T;
}

/** Zapisuje wynik zadania. Nowa wersja wchodzi do filmu, gdy ujęcie nie ma jeszcze aktualnej. */
function settle(project: ShotProject, promptId: string, change: Partial<Take>): ShotProject {
  const takes = project.takes.map((t) => (t.promptId === promptId ? { ...t, ...change } : t));
  const next = { ...project, takes };
  if (change.status !== "done") return next;
  const take = takes.find((t) => t.promptId === promptId);
  return {
    ...next,
    shots: next.shots.map((shot) => {
      if (shot.id !== take?.shotId) return shot;
      const key = takeKey(next, shot);
      const picked = pickedTake(next, shot);
      return !picked || (picked.key !== key && take.key === key) ? { ...shot, pick: promptId } : shot;
    }),
  };
}

/**
 * Ujęcia idą do kolejki ComfyUI od razu wszystkie, partiami, i liczą się także po zamknięciu strony.
 * Przeglądarka pilnuje pierwszego nieskończonego i po kolei odbiera wyniki.
 */
export function useShotTakes(project: ShotProject, update: Update) {
  const [error, setError] = useState<ErrorDetail | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [sending, setSending] = useState<number | null>(null);
  /** Postęp wysyłania, gdy klipów jest więcej niż w jednej partii. */
  const [upload, setUpload] = useState<{ sent: number; total: number } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [lost, setLost] = useState(false);
  const [queued, setQueued] = useState<JobProgress | null>(null);
  const [stitching, setStitching] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const clientRef = useRef<string | null>(null);
  const abortRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (!upload) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [upload]);

  const pending = project.takes.filter((t) => t.status === "pending");
  const current = pending[0] ?? null;
  const currentId = current?.promptId ?? null;
  const pipelineId = project.film?.pipelineId ?? null;
  const { live, open, close } = useLiveJob(currentId, current !== null || sending !== null);

  useEffect(() => {
    if (!currentId) return;
    let stopped = false;
    let timer = 0;
    let errors = 0;
    let unknowns = 0;
    const done = (change: Partial<Take>) => {
      setQueued(null);
      update((p) => settle(p, currentId, change));
    };
    const tick = async () => {
      try {
        const res = await fetch(`/api/jobs/${encodeURIComponent(currentId)}`);
        const { job } = (await res.json()) as { job?: JobPayload };
        if (stopped) return;
        if (!job) throw new Error("brak odpowiedzi");
        errors = 0;
        setLost(false);
        if (job.status === "completed") {
          const file = job.outputs?.find((o) => /\.mp4$/i.test(o.filename));
          return done(
            file ? { status: "done", file } : { status: "failed", error: "Laptop skończył, ale nie oddał pliku." }
          );
        }
        if (job.status === "failed") {
          return done({
            status: "failed",
            error: job.cancelled ? "Anulowane." : (job.progress?.errorMessage ?? "Nie udało się policzyć."),
          });
        }
        unknowns = job.status === "unknown" ? unknowns + 1 : 0;
        if (unknowns >= UNKNOWN_MAX) {
          return done({ status: "failed", error: "Laptop nie ma już tego zadania. Mógł się uruchomić ponownie." });
        }
        setQueued(job.status === "queued" ? (job.progress ?? null) : null);
      } catch {
        if (stopped) return;
        errors += 1;
        if (errors > 1) setLost(true);
      }
      timer = window.setTimeout(tick, Math.min(15_000, POLL_MS * (1 + errors)));
    };
    void tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [currentId, update]);

  useEffect(() => {
    if (currentId || sending !== null) return;
    clientRef.current = null;
    close();
  }, [currentId, sending, close]);

  useEffect(() => {
    if (!pipelineId) return;
    let stopped = false;
    let timer = 0;
    let errors = 0;
    const finish = (result: MediaRef | null, failure?: ErrorDetail) => {
      setStitching(false);
      if (failure) setError(failure);
      else setNote("Film gotowy. Jest też w Galerii.");
      update((p) => ({ ...p, film: null, result: result ?? p.result }));
    };
    const tick = async () => {
      try {
        const res = await fetch(`/api/video/pipeline/${encodeURIComponent(pipelineId)}`);
        const { job } = (await res.json()) as { job?: JobPayload };
        if (stopped) return;
        if (!job) throw new Error("brak odpowiedzi");
        errors = 0;
        if (job.status === "completed") return finish(job.outputs?.[0] ?? null);
        if (job.status === "failed") {
          return finish(null, { message: job.progress?.errorMessage ?? "Nie udało się skleić filmu." });
        }
        setStitching(job.progress?.stage === "stitch");
      } catch {
        if (stopped) return;
        errors += 1;
        if (errors >= 10) {
          return finish(null, {
            message: "Nie udało się wrócić do sklejania.",
            hint: "Zajrzyj do Galerii. Jeśli filmu tam nie ma, sklej go jeszcze raz.",
          });
        }
      }
      timer = window.setTimeout(tick, POLL_MS * (1 + errors));
    };
    void tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [pipelineId, update]);

  const active = current !== null || sending !== null || pipelineId !== null;
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [active]);

  const begin = useCallback((): number => {
    const at = Date.now();
    setError(null);
    setWarning(null);
    setNote(null);
    setNow(at);
    setSending(at);
    return at;
  }, []);
  const report = useCallback(
    (err: unknown) => setError(err instanceof SubmitError ? err.detail : offline),
    []
  );

  const drop = useCallback(
    async (takes: Take[]) => {
      const ids = takes.map((t) => t.promptId);
      if (ids.length === 0) return;
      try {
        await post("/api/jobs/cancel", { ids });
      } catch {
        return setWarning("Nie udało się anulować. Spróbuj jeszcze raz.");
      }
      ids.forEach(clearJobMarker);
      const gone = new Set(ids);
      // Klip, który zdążył się policzyć, zostaje.
      update((p) => ({ ...p, takes: p.takes.filter((t) => t.status !== "pending" || !gone.has(t.promptId)) }));
    },
    [update]
  );

  async function compute(shots: Shot[], versions: number) {
    if (sending !== null || shots.length === 0) return;
    const at = begin();
    const batch = current?.batch ?? at;
    const waiting = pending;
    const total = shots.length * versions;
    // Najpierw pierwsza wersja całości: film da się obejrzeć, zanim policzą się zapasowe.
    const parts: Shot[][] = [];
    for (let v = 0; v < versions; v += 1) {
      for (let i = 0; i < shots.length; i += SHOT_LIMITS.batch) parts.push(shots.slice(i, i + SHOT_LIMITS.batch));
    }
    abortRef.current = false;
    if (parts.length > 1) setUpload({ sent: 0, total });
    const sent: Take[] = [];
    const warnings = new Set<string>();
    try {
      await freeOnFamilySwitch("video", setNote);
      clientRef.current ??= await open();
      for (const part of parts) {
        if (abortRef.current || !mountedRef.current) break;
        const answer = await post<{
          takes: Array<{ shot: number; promptId: string }>;
          warnings: string[];
          complete: boolean;
        }>("/api/video/shots", {
          look: project.look.trim(),
          orientation: project.orientation,
          versions: 1,
          clientId: clientRef.current,
          shots: part.map((shot) => ({
            text: shotText(project, shot),
            scene: sceneOf(project, shot).look.trim(),
            durationSec: shot.durationSec,
            ...(shot.start ? { startImage: shot.start.name } : {}),
            ...(shot.start?.source ? { startImageSource: shot.start.source } : {}),
          })),
        });
        writeLastEngineFamily("video");
        const takes = answer.takes.map(({ shot, promptId }): Take => ({
          promptId,
          shotId: part[shot]!.id,
          key: takeKey(project, part[shot]!),
          batch,
          durationSec: part[shot]!.durationSec,
          orientation: project.orientation,
          status: "pending",
          file: null,
          error: null,
        }));
        sent.push(...takes);
        // Na innych stronach nagłówek czeka na ostatnie zadanie z tej paczki.
        writeJobMarker({ kind: "video", promptId: takes.at(-1)!.promptId, startedAt: batch });
        const add = (p: ShotProject): ShotProject => ({
          ...p,
          takes: [
            ...p.takes.filter((t) => t.status !== "failed" || !takes.some((n) => n.shotId === t.shotId)),
            ...takes,
          ],
        });
        // Po przejściu na inną stronę stan już nie żyje, a te klipy laptop i tak policzy.
        if (mountedRef.current) update(add);
        else saveProject(add(loadProject()));
        answer.warnings.forEach((w) => warnings.add(w));
        if (parts.length > 1) setUpload({ sent: sent.length, total });
        if (!answer.complete) throw new Error("niepełna partia");
      }
      if (abortRef.current) await drop([...waiting, ...sent]);
    } catch (err) {
      if (abortRef.current) await drop([...waiting, ...sent]);
      else if (sent.length === 0) report(err);
      else {
        setError({
          message: `Laptop przyjął ${sent.length} z ${total} klipów.`,
          hint: "Te już się liczą. Resztę dodasz przyciskiem „Policz brakujące” albo „Jeszcze jedna” przy ujęciu.",
        });
      }
    }
    if (warnings.size) setWarning([...warnings].join(" "));
    setUpload(null);
    setCancelling(false);
    setSending(null);
  }

  async function cancel() {
    setCancelling(true);
    // W trakcie wysyłania sprząta compute, gdy wróci bieżąca partia.
    if (upload) {
      abortRef.current = true;
      return;
    }
    await drop(pending);
    setCancelling(false);
  }

  async function stitch() {
    if (sending !== null || pipelineId) return;
    const takes = project.shots.map((shot) => pickedTake(project, shot));
    begin();
    try {
      const { pipelineId: id } = await post<{ pipelineId: string }>("/api/video/film", {
        clips: takes.map((t) => ({ ...t!.file!, durationSec: t!.durationSec })),
        sound: project.sound,
        music: project.music.trim() ? { prompt: project.music.trim(), bpm: project.bpm } : null,
        orientation: takes[0]!.orientation,
        film: {
          look: project.look,
          characters: project.characters,
          versions: project.versions,
          scenes: project.scenes.map(({ title, look }) => ({ title, look })),
          shots: project.shots.map((s) => ({
            text: s.text,
            durationSec: s.durationSec,
            scene: project.scenes.findIndex((scene) => scene.id === s.sceneId),
            ...(s.start ? { startImage: s.start.name } : {}),
          })),
        },
        clientId: `aigen-${crypto.randomUUID()}`,
      });
      update((p) => ({ ...p, film: { pipelineId: id, startedAt: Date.now() } }));
    } catch (err) {
      report(err);
    }
    setSending(null);
  }

  const takeView = current && live ? timelineView(live, now) : null;
  const batch = current ? project.takes.filter((t) => t.batch === current.batch) : [];
  const index = batch.filter((t) => t.status !== "pending").length + 1;
  const startedAt = sending ?? current?.batch ?? project.film?.startedAt ?? now;

  const run: Run | null = active
    ? {
        status: sending !== null && !upload ? "submitting" : queued ? "queued" : "running",
        promptId: currentId,
        pipelineId: null,
        progress: queued,
        startedAt,
        startKnown: true,
        chunkInfo: current ? { index, total: batch.length, label: "", noun: "Klip" } : null,
        recipe: null,
        cancelling,
        label: upload
          ? `Wysyłam ${upload.sent} z ${upload.total}`
          : current
            ? undefined
            : stitching || !project.music.trim() ? "Sklejam ujęcia" : "Komponuję muzykę",
      }
    : null;

  const runner: BarRunner = {
    run,
    view: takeView && current && !upload ? wholeBatch(takeView, current, batch) : null,
    elapsedMs: Math.max(0, now - startedAt),
    error,
    setError,
    warning: warning ?? (lost ? "Laptop chwilowo nie odpowiada. Próbuję dalej…" : null),
    note: upload ? "Nie zamykaj strony, dopóki nie wyślę wszystkich klipów." : note,
    cancel: (current && sending === null) || upload ? () => void cancel() : null,
  };

  return {
    runner,
    takeView,
    current,
    sending: sending !== null,
    compute,
    stitch,
    /** Anuluje liczone wersje ujęć, które znikają z filmu. */
    dropShots: (shots: Shot[]) =>
      void drop(shots.flatMap((shot) => takesOf(project, shot)).filter((t) => t.status === "pending")),
  };
}

/** Procent i czas całej paczki. Dłuższe ujęcia ważą więcej. */
function wholeBatch(view: TimelineView, current: Take, batch: Take[]): TimelineView {
  const sum = (takes: Take[]) => takes.reduce((n, t) => n + t.durationSec, 0);
  const rest = sum(batch.filter((t) => t.status === "pending" && t !== current));
  const done = sum(batch.filter((t) => t.status !== "pending"));
  return {
    ...view,
    percent:
      view.percent === null
        ? null
        : Math.min(99, Math.floor(((done + (view.percent / 100) * current.durationSec) / sum(batch)) * 100)),
    remainingMs:
      view.remainingMs === null || (rest > 0 && view.totalMs === null)
        ? null
        : view.remainingMs + (rest / current.durationSec) * (view.totalMs ?? 0),
  };
}
