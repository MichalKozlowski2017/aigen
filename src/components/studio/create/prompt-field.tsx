"use client";

import { useId, useLayoutEffect, useRef } from "react";
import { PROMPT_MAX } from "@/lib/studio/defaults";

/** Pole opisu: rośnie z tekstem, Cmd/Ctrl+Enter uruchamia generowanie. */
export function PromptField({
  value,
  onChange,
  onSubmit,
  label,
  placeholder,
  compact = false,
  maxLength = PROMPT_MAX,
  error,
  inputRef,
  children,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  label: string;
  placeholder: string;
  /** Telefon: niższe pole, etykieta tylko dla czytników. */
  compact?: boolean;
  maxLength?: number;
  error?: string | null;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  children?: React.ReactNode;
}) {
  const id = useId();
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const ref = inputRef ?? localRef;
  const maxRows = compact ? 5 : 12;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let width = -1;
    const fit = () => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      el.style.height = "auto";
      // W zamkniętym arkuszu pole ma zerowe wymiary: zmierzymy je po otwarciu.
      if (!width) return;
      const line = parseFloat(getComputedStyle(el).lineHeight) || 22;
      el.style.height = `${Math.min(el.scrollHeight + 2, line * maxRows + 24)}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [value, maxRows, ref]);

  return (
    <div>
      <label htmlFor={id} className={compact ? "sr-only" : "label mb-1.5"}>
        {label}
      </label>
      <textarea
        id={id}
        ref={ref}
        value={value}
        rows={compact ? 2 : 4}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onSubmit();
          }
        }}
        className="field block resize-none"
      />
      {error ? (
        <p id={`${id}-err`} className="mt-1.5 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      {value.length > maxLength * 0.9 ? (
        <p className="tnum mt-1 text-xs text-ink-2">{value.length} / {maxLength} znaków</p>
      ) : null}
      {children}
    </div>
  );
}

/** Zwijany podgląd tego, co faktycznie trafi do modelu. */
export function ModelPromptPreview({
  text,
  negative,
  busy,
  willExpand,
}: {
  text: string;
  negative?: string;
  busy: boolean;
  /** Model językowy na laptopie jeszcze rozwinie ten opis. */
  willExpand: boolean;
}) {
  if (!text && !busy) return null;
  return (
    <details className="group mt-2 text-sm">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded text-xs text-ink-2 underline-offset-4 hover:underline [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="transition-transform group-open:rotate-90">
          ›
        </span>
        Co dostanie model
        {busy ? <span aria-hidden> …</span> : null}
      </summary>
      <div className="rounded-lg border border-line bg-surface p-3">
        <p className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">
          {text || "…"}
        </p>
        {negative ? (
          <p className="mt-2 break-words font-mono text-xs leading-relaxed text-ink-2">
            Bez: {negative}
          </p>
        ) : null}
        {willExpand ? (
          <p className="mt-2 text-xs text-ink-2">
            Po kliknięciu Generuj model sam rozwinie to w dłuższy opis. Zobaczysz go przy
            wyniku.
          </p>
        ) : null}
      </div>
    </details>
  );
}
