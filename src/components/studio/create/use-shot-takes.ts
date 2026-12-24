"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { JobProgress } from "@/lib/studio/comfy-client";
import { writeLastEngineFamily } from "@/lib/studio/last-engine";
import { timelineView, type TimelineView } from "@/lib/studio/timeline";
import { clearJobMarker, writeJobMarker } from "../job-marker";
import type { MediaRef } from "./media";
import { pickedTake, shotText, takeKey, takesOf, type Shot, type ShotProject, type Take } from "./shot-project";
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
 * Ujęcia idą do kolejki ComfyUI wszystkie naraz i liczą się także po zamknięciu strony.
 * Przeglądarka pilnuje pierwszego nieskończonego i po kolei odbiera wyniki.
 */
export function useShotTakes(project: ShotProject, update: Update) {
  const [error, setError] = useState<ErrorDetail | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [sending, setSending] = useState<number | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [lost, setLost] = useState(false);
  const [queued, setQueued] = useState<JobProgress | null>(null);
  const [stitching, setStitching] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const clientRef = useRef<string | null>(null);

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

  const begin = useCallback((at: number) => {
    setError(null);
    setWarning(null);
    setNote(null);
    setNow(at);
    setSending(at);
  }, []);
  const report = useCallback(
    (err: unknown) => setError(err instanceof SubmitError ? err.detail : offline),
    []
  );

  const compute = useCallback(async (shots: Shot[], versions: number) => {
    if (sending !== null || shots.length === 0) return;
    const at = Date.now();
    begin(at);
    const batch = current?.batch ?? at;
    try {
      await freeOnFamilySwitch("video", setNote);
      clientRef.current ??= await open();
      const sent = await post<{ takes: Array<{ shot: number; promptId: string }>; warnings: string[] }>(
        "/api/video/shots",
        {
          look: project.look.trim(),
          orientation: project.orientation,
          versions,
          clientId: clientRef.current,
          shots: shots.map((shot) => ({
            text: shotText(project, shot),
            durationSec: shot.durationSec,
            ...(shot.start ? { startImage: shot.start.name } : {}),
            ...(shot.start?.source ? { startImageSource: shot.start.source } : {}),
          })),
        }
      );
      writeLastEngineFamily("video");
      const takes = sent.takes.map(({ shot, promptId }): Take => ({
        promptId,
        shotId: shots[shot]!.id,
        key: takeKey(project, shots[shot]!),
        batch,
        durationSec: shots[shot]!.durationSec,
        orientation: project.orientation,
        status: "pending",
        file: null,
        error: null,
      }));
      // Na innych stronach nagłówek czeka na ostatnie zadanie z tej paczki.
      writeJobMarker({ kind: "video", promptId: takes.at(-1)!.promptId, startedAt: batch });
      update((p) => ({
        ...p,
        takes: [...p.takes.filter((t) => t.status !== "failed" || !takes.some((n) => n.shotId === t.shotId)), ...takes],
      }));
      if (sent.warnings.length) setWarning(sent.warnings.join(" "));
    } catch (err) {
      report(err);
    }
    setSending(null);
  }, [sending, project, current, begin, report, open, update]);

  const drop = useCallback(
    async (takes: Take[]) => {
      // Od końca, żeby po przerwaniu bieżącego nie ruszyło następne.
      const failed = new Set<string>();
      for (const take of [...takes].reverse()) {
        const res = await fetch(`/api/jobs/${encodeURIComponent(take.promptId)}/cancel`, { method: "POST" }).catch(
          () => null
        );
        if (!res?.ok) failed.add(take.promptId);
        else clearJobMarker(take.promptId);
      }
      const gone = new Set(takes.map((t) => t.promptId).filter((id) => !failed.has(id)));
      update((p) => ({ ...p, takes: p.takes.filter((t) => !gone.has(t.promptId)) }));
      if (failed.size) setWarning("Nie wszystko udało się anulować. Spróbuj jeszcze raz.");
    },
    [update]
  );

  async function cancel() {
    if (pending.length === 0) return;
    setCancelling(true);
    await drop(pending);
    setCancelling(false);
  }

  async function stitch() {
    if (sending !== null || pipelineId) return;
    const takes = project.shots.map((shot) => pickedTake(project, shot));
    begin(Date.now());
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
          shots: project.shots.map((s) => ({
            text: s.text,
            durationSec: s.durationSec,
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
        status: sending !== null ? "submitting" : queued ? "queued" : "running",
        promptId: currentId,
        pipelineId: null,
        progress: queued,
        startedAt,
        startKnown: true,
        chunkInfo: current ? { index, total: batch.length, label: "", noun: "Klip" } : null,
        recipe: null,
        cancelling,
        label: current ? undefined : stitching || !project.music.trim() ? "Sklejam ujęcia" : "Komponuję muzykę",
      }
    : null;

  const runner: BarRunner = {
    run,
    view: takeView && current ? wholeBatch(takeView, current, batch) : null,
    elapsedMs: Math.max(0, now - startedAt),
    error,
    setError,
    warning: warning ?? (lost ? "Laptop chwilowo nie odpowiada. Próbuję dalej…" : null),
    note,
    cancel: current ? () => void cancel() : null,
  };

  return {
    runner,
    takeView,
    current,
    compute,
    stitch,
    /** Anuluje liczone wersje ujęcia, które znika z filmu. */
    dropShot: (shot: Shot) => {
      const waiting = takesOf(project, shot).filter((t) => t.status === "pending");
      if (waiting.length) void drop(waiting);
    },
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
