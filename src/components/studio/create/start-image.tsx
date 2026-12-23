"use client";

import { useEffect, useState } from "react";
import type { GalleryItem } from "@/lib/studio/types";
import { Modal, SheetHeader } from "../ui/controls";
import { IconClose, IconGrid, IconUpload } from "../ui/icons";

export type Dims = { width: number; height: number };

export const START_ACCEPT =
  "image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif,image/heic,image/heif,.heic,.heif";

/** Ile obrazu zostaje w kadrze filmu i z której strony ubywa. */
export function cropInfo(
  dims: Dims | null,
  target: Dims
): { keep: number; axis: "x" | "y" | null; note: string } {
  const frame = `${target.width} × ${target.height}`;
  if (!dims) return { keep: 1, axis: null, note: `Kadr filmu: ${frame}.` };
  const imageRatio = dims.width / dims.height;
  const targetRatio = target.width / target.height;
  if (Math.abs(imageRatio - targetRatio) / targetRatio < 0.02) {
    return { keep: 1, axis: null, note: `Kadr filmu: ${frame}. Obraz mieści się w całości.` };
  }
  if (imageRatio > targetRatio) {
    const keep = targetRatio / imageRatio;
    return {
      keep,
      axis: "x",
      note: `Kadr filmu: ${frame}. Boki obrazu zostaną obcięte (po ${Math.round(((1 - keep) / 2) * 100)}% z każdej strony).`,
    };
  }
  const keep = imageRatio / targetRatio;
  return {
    keep,
    axis: "y",
    note: `Kadr filmu: ${frame}. Góra i dół obrazu zostaną obcięte (po ${Math.round(((1 - keep) / 2) * 100)}%).`,
  };
}

/** Cały obraz startowy z przyciemnionym tym, co wypadnie poza kadr filmu. */
export function CropFrame({
  src,
  dims,
  target,
  onDims,
  style,
  className = "",
}: {
  src: string;
  dims: Dims | null;
  target: Dims;
  onDims?: (dims: Dims) => void;
  style?: React.CSSProperties;
  className?: string;
}) {
  const { keep, axis } = cropInfo(dims, target);
  const cut = `${((1 - keep) / 2) * 100}%`;
  const shade = "absolute bg-black/65";
  return (
    <div className={`relative overflow-hidden ${className}`} style={style}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt="Obraz startowy z zaznaczonym kadrem filmu"
        className="h-full w-full object-contain"
        onLoad={(e) => {
          const { naturalWidth, naturalHeight } = e.currentTarget;
          if (!dims && naturalWidth > 0) onDims?.({ width: naturalWidth, height: naturalHeight });
        }}
      />
      {axis === "x" ? (
        <>
          <div aria-hidden className={`${shade} inset-y-0 left-0`} style={{ width: cut }} />
          <div aria-hidden className={`${shade} inset-y-0 right-0`} style={{ width: cut }} />
          <div
            aria-hidden
            className="absolute inset-y-0 border-x border-white/80"
            style={{ left: cut, right: cut }}
          />
        </>
      ) : axis === "y" ? (
        <>
          <div aria-hidden className={`${shade} inset-x-0 top-0`} style={{ height: cut }} />
          <div aria-hidden className={`${shade} inset-x-0 bottom-0`} style={{ height: cut }} />
          <div
            aria-hidden
            className="absolute inset-x-0 border-y border-white/80"
            style={{ top: cut, bottom: cut }}
          />
        </>
      ) : null}
    </div>
  );
}

/** Wybór obrazu startowego: miniatura w kadrze, plik albo galeria, błąd tuż obok. */
export function StartImagePicker({
  previewUrl,
  target,
  busy,
  error,
  note,
  compact,
  optional,
  onPickFile,
  onOpenGallery,
  onShow,
  onClear,
  inputRef,
}: {
  previewUrl: string | null;
  target: Dims;
  busy: boolean;
  error: string | null;
  /** Zdanie o kadrze (co zostanie obcięte). */
  note: string | null;
  compact: boolean;
  /** Model umie zrobić film z samego opisu. */
  optional: boolean;
  onPickFile: (file: File | null | undefined) => void;
  onOpenGallery: () => void;
  /** Pokaż obraz startowy na dużym podglądzie. */
  onShow: () => void;
  onClear: () => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const [over, setOver] = useState(false);
  const thumb = compact ? "h-11 w-11" : "h-16 w-16";
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onPickFile(e.dataTransfer.files?.[0]);
      }}
      className={`rounded-lg ${over ? "outline outline-2 outline-offset-4 outline-ink" : ""}`}
    >
      {compact ? null : <p className="label mb-1.5">Obraz startowy{optional ? " (opcjonalnie)" : ""}</p>}
      <div className="flex items-center gap-2">
        {previewUrl ? (
          <button
            type="button"
            onClick={onShow}
            className={`${thumb} shrink-0 overflow-hidden rounded border border-line-strong`}
            aria-label="Pokaż obraz startowy i kadr filmu"
            title="Pokaż kadr na podglądzie"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt=""
              className="h-full w-full object-cover"
              style={{ aspectRatio: `${target.width} / ${target.height}` }}
            />
          </button>
        ) : (
          <div
            aria-hidden
            className={`${thumb} shrink-0 rounded border border-dashed ${
              error ? "border-danger" : "border-line-strong"
            }`}
          />
        )}
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          className="btn min-w-0 flex-1 px-2.5"
        >
          <IconUpload className="shrink-0" />
          <span className="truncate">
            {busy ? "Wgrywam…" : previewUrl ? "Zmień plik" : compact ? "Obraz startowy" : "Wybierz plik"}
          </span>
        </button>
        <button type="button" onClick={onOpenGallery} disabled={busy} className="btn shrink-0 px-2.5">
          <IconGrid />
          Z galerii
        </button>
        {previewUrl ? (
          <button
            type="button"
            onClick={onClear}
            disabled={busy}
            className="btn btn-icon shrink-0"
            aria-label="Usuń obraz startowy"
            title="Usuń obraz startowy"
          >
            <IconClose />
          </button>
        ) : null}
        <input
          ref={inputRef}
          type="file"
          accept={START_ACCEPT}
          className="hidden"
          tabIndex={-1}
          aria-label="Plik obrazu startowego"
          onChange={(e) => {
            onPickFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      {error ? (
        <p role="alert" className="mt-1.5 text-sm text-danger">
          {error}
        </p>
      ) : note && previewUrl ? (
        <p className={`mt-1.5 text-xs text-ink-2 ${compact ? "line-clamp-2" : ""}`}>{note}</p>
      ) : compact ? null : (
        <p className="mt-1.5 text-xs text-ink-2">
          {optional
            ? "Pierwsza klatka filmu. Bez obrazu film powstanie z samego opisu. "
            : "Pierwsza klatka filmu. "}
          Możesz też upuścić plik na podgląd. Zdjęcia z iPhone’a (HEIC)
          też działają.
        </p>
      )}
    </div>
  );
}

/** Okno wyboru obrazu z galerii (miniatury, od najnowszych). */
export function GalleryPicker({
  open,
  onClose,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (item: GalleryItem) => void;
}) {
  const [items, setItems] = useState<GalleryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetch("/api/gallery?kind=image&limit=60")
      .then((res) => res.json())
      .then((data: { ok?: boolean; items?: GalleryItem[]; error?: string }) => {
        if (cancelled) return;
        if (!data.ok) throw new Error(data.error ?? "");
        setItems(data.items ?? []);
        setError(null);
      })
      .catch(() => {
        if (!cancelled) setError("Nie udało się wczytać galerii. Spróbuj ponownie za chwilę.");
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  return (
    <Modal open={open} onClose={onClose} label="Wybierz obraz z galerii">
      <div className="thin-scroll max-h-[88dvh] overflow-y-auto sm:max-h-[80dvh]">
        <SheetHeader title="Wybierz obraz startowy" onClose={onClose} />
        <div className="p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          {error ? (
            <p role="alert" className="p-2 text-sm text-danger">
              {error}
            </p>
          ) : items === null ? (
            <p role="status" className="p-2 text-sm text-ink-2">
              Wczytuję…
            </p>
          ) : items.length === 0 ? (
            <p className="p-2 text-sm text-ink-2">
              W galerii nie ma jeszcze obrazów. Najpierw zrób obraz.
            </p>
          ) : (
            <ul className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
              {items.map((item, i) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onPick(item)}
                    aria-label={`Obraz ${i + 1}`}
                    className="block w-full overflow-hidden rounded bg-surface"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.thumbUrl ?? item.url}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="aspect-square w-full object-cover transition-opacity hover:opacity-85"
                    />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}
