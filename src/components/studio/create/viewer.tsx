"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Recipe } from "@/lib/studio/types";
import { Modal } from "../ui/controls";
import {
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconDice,
  IconDownload,
  IconFilm,
  IconMinus,
  IconPlus,
  IconRepeat,
  IconUse,
} from "../ui/icons";
import {
  engineLabel,
  itemUrl,
  ratioLabel,
  styleLabels,
  type StudioItem, itemThumb } from "./media";

const ZOOMS = [0.5, 1, 2, 4];

/** Obraz z powiększeniem: klik przełącza dopasowanie i 100%, przeciąganie przesuwa. */
function ZoomImage({ src, thumb, alt }: { src: string; thumb?: string; alt: string }) {
  const [zoom, setZoom] = useState<number | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const focal = useRef<{ x: number; y: number }>({ x: 0.5, y: 0.5 });
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(
    null
  );

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box || zoom == null) return;
    box.scrollLeft = focal.current.x * box.scrollWidth - box.clientWidth / 2;
    box.scrollTop = focal.current.y * box.scrollHeight - box.clientHeight / 2;
  }, [zoom]);

  function step(dir: 1 | -1) {
    const box = boxRef.current;
    if (box && zoom != null) {
      focal.current = {
        x: (box.scrollLeft + box.clientWidth / 2) / Math.max(1, box.scrollWidth),
        y: (box.scrollTop + box.clientHeight / 2) / Math.max(1, box.scrollHeight),
      };
    } else {
      focal.current = { x: 0.5, y: 0.5 };
    }
    setZoom((current) => {
      const fit =
        natural && box
          ? Math.min(box.clientWidth / natural.w, box.clientHeight / natural.h, 1)
          : 0.5;
      const from = current ?? fit;
      const next =
        dir > 0 ? ZOOMS.find((z) => z > from + 0.01) : [...ZOOMS].reverse().find((z) => z < from - 0.01);
      if (next == null) return dir > 0 ? current : null;
      return next <= fit ? null : next;
    });
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, textarea")) return;
      if (e.key === "+" || e.key === "=") step(1);
      else if (e.key === "-") step(-1);
      else if (e.key === "0") setZoom(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <>
      <div
        ref={boxRef}
        className={`thin-scroll relative flex h-full w-full overflow-auto ${
          zoom == null ? "cursor-zoom-in" : "cursor-grab active:cursor-grabbing"
        }`}
        onPointerDown={(e) => {
          if (e.pointerType !== "mouse" || e.button !== 0) return;
          const box = boxRef.current!;
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            left: box.scrollLeft,
            top: box.scrollTop,
            moved: false,
          };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          const box = boxRef.current;
          if (!d || !box) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
          box.scrollLeft = d.left - dx;
          box.scrollTop = d.top - dy;
        }}
        onPointerUp={() => {
          window.setTimeout(() => (drag.current = null), 0);
        }}
        onPointerLeave={() => (drag.current = null)}
        onClick={(e) => {
          if (drag.current?.moved) return;
          if (!(e.target instanceof HTMLImageElement)) return;
          const rect = e.target.getBoundingClientRect();
          focal.current = {
            x: (e.clientX - rect.left) / rect.width,
            y: (e.clientY - rect.top) / rect.height,
          };
          setZoom((z) => (z == null ? 1 : null));
        }}
      >
        {/* Miniatura od razu, zanim dojedzie pełny plik. */}
        {!natural && thumb && thumb !== src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={thumb}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 m-auto max-h-full max-w-full object-contain opacity-70"
          />
        ) : null}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          draggable={false}
          onLoad={(e) =>
            setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
          }
          className={`anim-fade relative m-auto select-none ${
            zoom == null ? "max-h-full max-w-full object-contain" : "max-w-none"
          }`}
          style={zoom != null && natural ? { width: natural.w * zoom } : undefined}
        />
      </div>
      <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center rounded-lg border border-line bg-veil backdrop-blur">
        <button
          type="button"
          className="btn btn-quiet btn-icon"
          onClick={() => step(-1)}
          disabled={zoom == null}
          aria-label="Pomniejsz"
        >
          <IconMinus />
        </button>
        <button
          type="button"
          className="btn btn-quiet tnum min-w-24 px-2 font-mono text-xs"
          onClick={() => {
            focal.current = { x: 0.5, y: 0.5 };
            setZoom((z) => (z == null ? 1 : null));
          }}
          aria-label={zoom == null ? "Pokaż w skali 100%" : "Dopasuj do ekranu"}
        >
          {zoom == null ? "Dopasowany" : `${Math.round(zoom * 100)}%`}
        </button>
        <button
          type="button"
          className="btn btn-quiet btn-icon"
          onClick={() => step(1)}
          disabled={zoom === ZOOMS[ZOOMS.length - 1]}
          aria-label="Powiększ"
        >
          <IconPlus />
        </button>
      </div>
    </>
  );
}

export type ViewerActions = {
  onVariant: (item: StudioItem, recipe: Recipe) => void;
  onRepeat: (item: StudioItem, recipe: Recipe) => void;
  onUse: (item: StudioItem, recipe: Recipe) => void;
  onMakeVideo?: (item: StudioItem) => void;
  onDownload: (item: StudioItem) => void;
};

const DATE = new Intl.DateTimeFormat("pl-PL", {
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

type Loaded = Record<string, Recipe | null | "error">;

/** Podgląd na cały ekran: powiększenie, opis, ustawienia i te same akcje co przy wyniku. */
export function Viewer({
  items,
  index,
  onIndex,
  onClose,
  actions,
  lazyRecipes = false,
  busy = false,
}: {
  items: StudioItem[];
  /** null = zamknięty */
  index: number | null;
  onIndex: (index: number) => void;
  onClose: () => void;
  actions: ViewerActions;
  /** Galeria: opis i ustawienia doczytujemy z pliku dopiero po otwarciu. */
  lazyRecipes?: boolean;
  busy?: boolean;
}) {
  const [loaded, setLoaded] = useState<Loaded>({});
  const item = index != null ? (items[index] ?? null) : null;
  const itemId = item?.id ?? null;
  const needsRecipe = Boolean(item && lazyRecipes && !item.recipe && !(item.id in loaded));
  const ref = item?.ref;

  useEffect(() => {
    if (!needsRecipe || !itemId || !ref) return;
    let cancelled = false;
    const q = new URLSearchParams({
      filename: ref.filename,
      subfolder: ref.subfolder || "",
      type: ref.type || "output",
    });
    fetch(`/api/gallery/recipe?${q.toString()}`)
      .then((res) => res.json())
      .then((data: { ok?: boolean; recipe?: Recipe | null }) => {
        if (!cancelled) {
          setLoaded((prev) => ({ ...prev, [itemId]: data.ok ? (data.recipe ?? null) : "error" }));
        }
      })
      .catch(() => {
        if (!cancelled) setLoaded((prev) => ({ ...prev, [itemId]: "error" }));
      });
    return () => {
      cancelled = true;
    };
  }, [needsRecipe, itemId, ref]);

  const hasPrev = index != null && index > 0;
  const hasNext = index != null && index < items.length - 1;

  useEffect(() => {
    if (index == null) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, textarea, video")) return;
      if (e.key === "ArrowLeft" && index > 0) onIndex(index - 1);
      if (e.key === "ArrowRight" && index < items.length - 1) onIndex(index + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, items.length, onIndex]);

  const fromFile = item ? loaded[item.id] : undefined;
  const recipe: Recipe | null = item?.recipe ?? (fromFile && fromFile !== "error" ? fromFile : null);
  const loading = needsRecipe;
  const styles = styleLabels(recipe);
  const ratio = ratioLabel(recipe?.width, recipe?.height);
  const cannotRun = !recipe
    ? "Ten plik nie ma zapisanych ustawień"
    : busy
      ? "Poczekaj, aż skończy się bieżące zadanie"
      : undefined;

  return (
    <Modal
      open={item !== null}
      onClose={onClose}
      label={item?.kind === "video" ? "Podgląd filmu" : "Podgląd obrazu"}
      variant="full"
    >
      {item ? (
        <div className="flex h-full flex-col lg:flex-row">
          <div className="relative min-h-0 flex-1 bg-stage">
            {item.kind === "video" ? (
              <div className="flex h-full items-center justify-center p-2">
                <video
                  key={item.id}
                  src={itemUrl(item)}
                  controls
                  autoPlay
                  loop
                  playsInline
                  className="max-h-full max-w-full"
                />
              </div>
            ) : (
              <ZoomImage key={item.id} src={itemUrl(item)} thumb={itemThumb(item)} alt={recipe?.prompt ?? "Obraz"} />
            )}
            <button
              type="button"
              onClick={onClose}
              className="btn btn-icon absolute right-3 top-3 border-line bg-veil backdrop-blur"
              aria-label="Zamknij podgląd"
            >
              <IconClose />
            </button>
            {hasPrev ? (
              <button
                type="button"
                onClick={() => onIndex(index! - 1)}
                className="btn btn-icon absolute left-3 top-1/2 -translate-y-1/2 border-line bg-veil backdrop-blur"
                aria-label="Poprzedni"
              >
                <IconChevronLeft />
              </button>
            ) : null}
            {hasNext ? (
              <button
                type="button"
                onClick={() => onIndex(index! + 1)}
                className="btn btn-icon absolute right-3 top-1/2 -translate-y-1/2 border-line bg-veil backdrop-blur"
                aria-label="Następny"
              >
                <IconChevronRight />
              </button>
            ) : null}
          </div>

          <aside
            aria-label="Opis i ustawienia"
            className="thin-scroll max-h-[44dvh] shrink-0 space-y-4 overflow-y-auto border-t border-line bg-bg p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] lg:max-h-none lg:w-[23rem] lg:border-l lg:border-t-0"
          >
            {item.finishedAt ? (
              <p className="text-xs text-ink-2">{DATE.format(new Date(item.finishedAt))}</p>
            ) : null}

            {loading ? (
              <p className="text-sm text-ink-2" role="status">
                Czytam ustawienia z pliku…
              </p>
            ) : recipe ? (
              <>
                <div>
                  <h2 className="label">Opis</h2>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed">
                    {recipe.prompt}
                  </p>
                  {recipe.partial ? (
                    <p className="mt-1.5 text-xs text-ink-2">
                      Odtworzony ze starszego pliku: może być po angielsku i bez części słów.
                    </p>
                  ) : null}
                </div>
                {item.expandedPrompt ? (
                  <details>
                    <summary className="inline-flex min-h-11 cursor-pointer items-center text-xs text-ink-2 underline-offset-4 hover:underline">
                      Opis rozwinięty przez model
                    </summary>
                    <p className="whitespace-pre-wrap rounded-lg border border-line bg-surface p-3 font-mono text-xs leading-relaxed">
                      {item.expandedPrompt}
                    </p>
                  </details>
                ) : null}
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                  {styles.length > 0 ? (
                    <>
                      <dt className="text-ink-2">Styl</dt>
                      <dd>{styles.join(", ")}</dd>
                    </>
                  ) : null}
                  <dt className="text-ink-2">Model</dt>
                  <dd>{engineLabel(recipe.engine)}</dd>
                  {recipe.width && recipe.height ? (
                    <>
                      <dt className="text-ink-2">Rozmiar</dt>
                      <dd className="tnum font-mono text-xs leading-6">
                        {recipe.width} × {recipe.height}
                        {ratio ? ` (${ratio})` : ""}
                      </dd>
                    </>
                  ) : null}
                  {recipe.kind === "video" && recipe.durationSec ? (
                    <>
                      <dt className="text-ink-2">Czas</dt>
                      <dd>{recipe.durationSec} s</dd>
                    </>
                  ) : null}
                  {recipe.seed != null ? (
                    <>
                      <dt className="text-ink-2">Seed</dt>
                      <dd className="tnum select-all font-mono text-xs leading-6">{recipe.seed}</dd>
                    </>
                  ) : null}
                  {recipe.kind === "image" && recipe.negativePrompt ? (
                    <>
                      <dt className="text-ink-2">Bez</dt>
                      <dd className="break-words">{recipe.negativePrompt}</dd>
                    </>
                  ) : null}
                </dl>
              </>
            ) : (
              <p className="text-sm text-ink-2">
                {fromFile === "error"
                  ? "Nie udało się odczytać ustawień tego pliku."
                  : "Ten plik nie ma zapisanych ustawień (powstał przed ich wprowadzeniem)."}
              </p>
            )}

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                className="btn"
                disabled={!recipe || busy}
                title={cannotRun ?? "Te same ustawienia, nowy seed"}
                onClick={() => recipe && actions.onVariant(item, recipe)}
              >
                <IconDice /> Wariant
              </button>
              <button
                type="button"
                className="btn"
                disabled={!recipe || busy}
                title={cannotRun ?? "Te same ustawienia i ten sam seed"}
                onClick={() => recipe && actions.onRepeat(item, recipe)}
              >
                <IconRepeat /> Powtórz
              </button>
              <button
                type="button"
                className="btn"
                disabled={!recipe}
                onClick={() => recipe && actions.onUse(item, recipe)}
              >
                <IconUse /> Użyj ustawień
              </button>
              {actions.onMakeVideo && item.kind === "image" ? (
                <button type="button" className="btn" onClick={() => actions.onMakeVideo!(item)}>
                  <IconFilm /> Zrób film
                </button>
              ) : null}
              <button type="button" className="btn" onClick={() => actions.onDownload(item)}>
                <IconDownload /> Pobierz
              </button>
            </div>
            <p className="tnum break-all font-mono text-xs text-ink-2">{item.ref.filename}</p>
          </aside>
        </div>
      ) : null}
    </Modal>
  );
}
