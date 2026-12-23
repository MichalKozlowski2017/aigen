"use client";

import { useEffect, useId, useRef } from "react";
import { IconChevronDown, IconClose } from "./icons";

/** Grupa wykluczających się przełączników (role=radiogroup, strzałki zmieniają wybór). */
export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  columns,
  className = "",
}: {
  label: string;
  value: T | null;
  options: readonly { id: T; label: React.ReactNode; name?: string; title?: string }[];
  onChange: (id: T) => void;
  columns?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  function onKeyDown(e: React.KeyboardEvent) {
    const dir =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!dir) return;
    e.preventDefault();
    const current = options.findIndex((o) => o.id === value);
    const next = options[(Math.max(0, current) + dir + options.length) % options.length]!;
    onChange(next.id);
    const buttons = ref.current?.querySelectorAll<HTMLButtonElement>("button");
    buttons?.[options.indexOf(next)]?.focus();
  }

  const selectedIndex = options.findIndex((o) => o.id === value);

  return (
    <div
      ref={ref}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={`grid gap-1.5 ${className}`}
      style={{
        gridTemplateColumns: `repeat(${columns ?? options.length}, minmax(0, 1fr))`,
      }}
    >
      {options.map((opt, i) => {
        const checked = opt.id === value;
        return (
          <button
            key={String(opt.id)}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={opt.name}
            title={opt.title}
            tabIndex={checked || (selectedIndex < 0 && i === 0) ? 0 : -1}
            onClick={() => onChange(opt.id)}
            className="seg"
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/** Rozwijana sekcja na rzadziej zmieniane ustawienia. */
export function Disclosure({
  title,
  summary,
  open,
  onToggle,
  children,
}: {
  title: string;
  summary?: string;
  open: boolean;
  onToggle: (open: boolean) => void;
  children: React.ReactNode;
}) {
  const id = useId();
  return (
    <div className="border-t border-line">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => onToggle(!open)}
        className="flex min-h-11 w-full items-center justify-between gap-3 py-2 text-left text-sm font-medium text-ink"
      >
        <span>{title}</span>
        <span className="flex min-w-0 items-center gap-2 text-ink-2">
          {summary && !open ? (
            <span className="truncate text-xs font-normal">{summary}</span>
          ) : null}
          <IconChevronDown
            className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </span>
      </button>
      <div id={id} hidden={!open} className="space-y-4 pb-4 pt-1">
        {children}
      </div>
    </div>
  );
}

/**
 * Okno na natywnym <dialog>: fokus zostaje w środku, Esc zamyka,
 * po zamknięciu fokus wraca na przycisk, który je otworzył.
 */
export function Modal({
  open,
  onClose,
  label,
  variant = "sheet",
  children,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  /** sheet: arkusz od dołu (telefon) / okno na środku (komputer); full: cały ekran */
  variant?: "sheet" | "full";
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={
        variant === "full"
          ? "m-0 h-dvh max-h-none w-screen max-w-none bg-stage p-0"
          : "anim-sheet m-0 mt-auto max-h-[88dvh] w-full max-w-none rounded-t-2xl border-t border-line bg-bg p-0 sm:m-auto sm:max-w-lg sm:rounded-2xl sm:border"
      }
    >
      {open ? children : null}
    </dialog>
  );
}

export function SheetHeader({
  title,
  onClose,
  closeLabel = "Zamknij",
}: {
  title: string;
  onClose: () => void;
  closeLabel?: string;
}) {
  return (
    <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line bg-bg py-1.5 pl-4 pr-1.5">
      <h2 className="text-base font-semibold">{title}</h2>
      <button type="button" onClick={onClose} className="btn btn-quiet btn-icon" aria-label={closeLabel}>
        <IconClose />
      </button>
    </div>
  );
}

/** Pole liczbowe, które da się wyczyścić i wpisać od nowa (bez „0768”). */
export function NumberInput({
  value,
  onChange,
  invalid,
  describedBy,
  className = "",
  ...rest
}: {
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  describedBy?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type">) {
  return (
    <input
      {...rest}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      value={value}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, "").slice(0, 10))}
      className={`field tnum ${className}`}
    />
  );
}
