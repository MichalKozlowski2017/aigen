"use client";

import { IconStop } from "../ui/icons";
import { formatElapsed } from "./media";
import { phaseLabel, remainingLabel, type ErrorDetail, type BarRunner } from "./use-job-runner";

export function ErrorBox({ error, onClose }: { error: ErrorDetail; onClose?: () => void }) {
  return (
    <div
      role="alert"
      className="rounded-lg border border-danger bg-danger-bg px-3 py-2.5 text-sm text-danger"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="whitespace-pre-line font-medium">{error.message}</p>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="-my-1.5 -mr-2 flex h-11 shrink-0 items-center px-2 text-xs underline underline-offset-4"
          >
            Zamknij
          </button>
        ) : null}
      </div>
      {error.hint ? <p className="mt-1 text-ink">{error.hint}</p> : null}
      {error.linkHref ? (
        <a
          href={error.linkHref}
          target="_blank"
          rel="noreferrer"
          className="mt-1 inline-flex min-h-11 items-center text-ink underline underline-offset-4"
        >
          {error.linkLabel ?? "Więcej"}
        </a>
      ) : null}
      {error.details ? (
        <details className="mt-1 text-ink">
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-xs underline-offset-4 hover:underline">
            Szczegóły techniczne
          </summary>
          <pre className="thin-scroll max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-surface p-2 font-mono text-xs">
            {error.details}
          </pre>
        </details>
      ) : null}
    </div>
  );
}

/**
 * Główny przycisk razem z tym, co dzieje się po kliknięciu: postęp, anulowanie,
 * błąd. Wszystko w jednym miejscu, tam gdzie przed chwilą była ręka.
 */
export function RunBar({
  runner,
  kind,
  label,
  onGenerate,
  disabled = false,
  disabledReason,
  leading,
  showShortcut = false,
}: {
  runner: BarRunner;
  kind: "image" | "video";
  label: string;
  onGenerate: () => void;
  disabled?: boolean;
  disabledReason?: string | null;
  /** Telefon: przycisk „Ustawienia” obok głównego. */
  leading?: React.ReactNode;
  showShortcut?: boolean;
}) {
  const { run, view, elapsedMs, error, warning, note } = runner;
  const percent = view?.percent ?? null;
  const phase = run ? phaseLabel(run, view) : "";
  const remaining = remainingLabel(view);
  // Czytnik ekranu słyszy zmianę etapu, nie każdy krok.
  const announced = phase.replace(/ · krok.*$/, "");

  return (
    <div className="space-y-2">
      {error ? <ErrorBox error={error} onClose={() => runner.setError(null)} /> : null}
      {warning ? (
        <p role="status" className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          {warning}
        </p>
      ) : null}
      {note && !error ? (
        <p role="status" className="text-sm text-ink-2">
          {note}
        </p>
      ) : null}
      <p className="sr-only" role="status" aria-live="polite">
        {run ? announced : ""}
      </p>
      <div className="flex gap-2">
        {leading}
        {run ? (
          <>
            <div
              role="progressbar"
              aria-label={kind === "video" ? "Postęp filmu" : "Postęp obrazu"}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent ?? undefined}
              aria-valuetext={[phase, percent != null ? `${percent}%` : null, remaining].filter(Boolean).join(", ")}
              className="relative flex min-h-12 min-w-0 flex-1 items-center justify-between gap-3 overflow-hidden rounded-lg border border-line-strong bg-surface px-3 text-sm"
            >
              <span className="truncate font-medium">{phase}</span>
              <span className="tnum shrink-0 font-mono text-xs text-ink-2">
                {percent != null ? `${percent}% · ` : ""}
                {formatElapsed(elapsedMs)}
              </span>
              <span className="absolute inset-x-0 bottom-0 h-0.5 bg-line" aria-hidden>
                {percent != null ? (
                  <span
                    className="block h-full origin-left bg-action transition-transform duration-500"
                    style={{ transform: `scaleX(${percent / 100})` }}
                  />
                ) : (
                  <span className="anim-slide block h-full w-1/4 bg-action" />
                )}
              </span>
            </div>
            {runner.cancel ? (
              <button
                type="button"
                onClick={runner.cancel}
                disabled={run.cancelling}
                className="btn min-h-12 shrink-0"
              >
                <IconStop />
                Anuluj
              </button>
            ) : null}
          </>
        ) : (
          <button
            type="button"
            onClick={onGenerate}
            disabled={disabled}
            className="btn btn-primary min-h-12 flex-1 text-base"
          >
            {label}
            {showShortcut ? (
              <kbd className="ml-1 hidden rounded border border-current px-1.5 py-0.5 font-mono text-xs font-normal opacity-80 lg:inline">
                {typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)
                  ? "⌘↵"
                  : "Ctrl ↵"}
              </kbd>
            ) : null}
          </button>
        )}
      </div>
      {!run && disabled && disabledReason ? (
        <p className="text-xs text-ink-2">{disabledReason}</p>
      ) : null}
    </div>
  );
}
