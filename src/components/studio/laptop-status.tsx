"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  clearJobMarker,
  readJobMarker,
  subscribeJobMarker,
  type JobMarker,
} from "./job-marker";

type Health = "checking" | "online" | "offline";

const HEALTH_INTERVAL_MS = 45_000;
const JOB_INTERVAL_MS = 4_000;

/** Stan laptopa jako mała kropka. Słowa pojawiają się dopiero, gdy coś nie działa albo trwa praca. */
export function LaptopStatus() {
  const pathname = usePathname();
  const [health, setHealth] = useState<Health>("checking");
  const [open, setOpen] = useState(false);
  const [finished, setFinished] = useState<JobMarker | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const marker = useSyncExternalStore(subscribeJobMarker, readJobMarker, () => null);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        const data = (await res.json()) as { health?: { online?: boolean } };
        if (!cancelled) setHealth(data.health?.online ? "online" : "offline");
      } catch {
        if (!cancelled) setHealth("offline");
      }
    };
    void check();
    const id = window.setInterval(check, HEALTH_INTERVAL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  // Strona tworzenia sama pilnuje swojego zadania; tu pilnujemy go na pozostałych.
  const jobPage = marker ? (marker.kind === "video" ? "/video" : "/generate") : null;
  const watchHere = Boolean(marker && jobPage && pathname !== jobPage && pathname !== "/");
  const watchedId = watchHere ? marker!.promptId : null;

  useEffect(() => {
    if (!watchedId) return;
    let cancelled = false;
    let timer = 0;
    const tick = async () => {
      try {
        const res = await fetch(`/api/jobs/${encodeURIComponent(watchedId)}`);
        const data = (await res.json()) as { job?: { status?: string; cancelled?: boolean } };
        if (cancelled) return;
        const status = data.job?.status;
        if (status === "completed") {
          const done = readJobMarker();
          clearJobMarker(watchedId);
          setFinished(done);
          return;
        }
        if (status === "failed" || status === "unknown") {
          clearJobMarker(watchedId);
          return;
        }
      } catch {
        /* spróbujemy za chwilę */
      }
      if (!cancelled) timer = window.setTimeout(tick, JOB_INTERVAL_MS);
    };
    timer = window.setTimeout(tick, 600);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [watchedId]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const label =
    health === "online"
      ? "Laptop gotowy"
      : health === "offline"
        ? "Laptop nie odpowiada"
        : "Sprawdzam laptopa";
  const dot =
    health === "online" ? "bg-ok" : health === "offline" ? "bg-danger" : "bg-line-strong";
  const finishedHere = finished && !marker ? finished : null;

  return (
    <div ref={boxRef} className="relative flex items-center">
      {watchHere && jobPage ? (
        <Link href={jobPage} className="btn btn-quiet px-2 text-xs sm:text-sm">
          <span className="relative block h-1 w-6 overflow-hidden rounded-full bg-line" aria-hidden>
            <span className="anim-slide absolute inset-y-0 left-0 w-2 rounded-full bg-ink" />
          </span>
          {marker!.kind === "video" ? "Trwa film" : "Trwa obraz"}
        </Link>
      ) : finishedHere ? (
        <Link
          href={finishedHere.kind === "video" ? "/video" : "/generate"}
          onClick={() => setFinished(null)}
          className="btn btn-quiet px-2 text-xs underline underline-offset-4 sm:text-sm"
        >
          {finishedHere.kind === "video" ? "Film gotowy" : "Obraz gotowy"}
        </Link>
      ) : null}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={label}
        className="btn btn-quiet gap-2 px-3 text-xs font-normal text-ink-2"
      >
        <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden />
        {health === "offline" ? <span className="text-danger">Laptop nie odpowiada</span> : null}
      </button>
      {open ? (
        <div className="anim-fade absolute right-0 top-full z-50 mt-1 w-64 rounded-lg border border-line bg-surface p-3 text-sm shadow-lg">
          <p className="font-medium" role="status">
            {label}
          </p>
          <p className="mt-1 text-xs text-ink-2">
            {health === "offline"
              ? "Sprawdź, czy laptop jest włączony i nie śpi. Panel spróbuje ponownie sam."
              : "Obrazy i filmy liczy Twój laptop z kartą graficzną."}
          </p>
          <Link
            href="/settings"
            onClick={() => setOpen(false)}
            className="mt-2 inline-flex min-h-11 items-center text-xs font-medium underline underline-offset-4"
          >
            Stan i modele w Ustawieniach
          </Link>
        </div>
      ) : null}
    </div>
  );
}
