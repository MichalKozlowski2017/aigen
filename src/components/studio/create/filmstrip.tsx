"use client";

import { IconPlay } from "../ui/icons";
import { itemThumb, itemUrl, type StudioItem } from "./media";

/** Numer klatki z nazwy pliku: „txt2img-flux3_00027_.png” → „27”. */
function frameNumber(item: StudioItem): string {
  const match = /(\d{3,})(?!.*\d)/.exec(item.ref.filename.replace(/\.\w+$/, ""));
  return match ? String(Number(match[1])) : "";
}

/** Pasek ostatnich wyników, jak stykówka: kliknięcie wraca do wyniku. */
export function Filmstrip({
  items,
  selectedId,
  compareId,
  comparing,
  pending,
  pendingActive,
  onSelect,
  onPending,
}: {
  items: StudioItem[];
  selectedId: string | null;
  compareId: string | null;
  comparing: boolean;
  /** Trwa zadanie: pierwsza klatka to jego miejsce. */
  pending: boolean;
  pendingActive: boolean;
  onSelect: (item: StudioItem) => void;
  onPending: () => void;
}) {
  if (items.length === 0 && !pending) return null;
  return (
    <div className="border-t border-line">
      {comparing ? (
        <p className="px-3 pt-2 text-xs text-ink-2 lg:px-6" role="status">
          Wybierz z paska drugi wynik do porównania.
        </p>
      ) : null}
      <ul
        aria-label="Ostatnie wyniki"
        className="thin-scroll flex gap-2 overflow-x-auto px-3 py-2 lg:px-6"
      >
        {pending ? (
          <li className="shrink-0">
            <button
              type="button"
              onClick={onPending}
              aria-label="Pokaż trwające zadanie"
              aria-pressed={pendingActive}
              className={`relative block h-14 w-14 overflow-hidden rounded border bg-surface lg:h-16 lg:w-16 ${
                pendingActive ? "border-ink outline outline-2 outline-ink" : "border-line-strong"
              }`}
            >
              <span className="anim-develop absolute inset-0 bg-raised" aria-hidden />
            </button>
            <span className="mt-0.5 block text-center font-mono text-xs text-ink-2">…</span>
          </li>
        ) : null}
        {items.map((item) => {
          const selected = !pendingActive && item.id === selectedId;
          const isB = comparing && item.id === compareId;
          const number = frameNumber(item);
          return (
            <li key={item.id} className="shrink-0">
              <button
                type="button"
                onClick={() => onSelect(item)}
                aria-pressed={selected || isB}
                aria-label={`Wynik ${number}${item.recipe?.prompt ? `: ${item.recipe.prompt.slice(0, 60)}` : ""}`}
                className={`relative block h-14 w-14 overflow-hidden rounded bg-surface lg:h-16 lg:w-16 ${
                  selected || isB ? "outline outline-2 outline-offset-1 outline-ink" : ""
                }`}
              >
                {item.kind === "video" ? (
                  <>
                    <video
                      src={`${itemUrl(item)}#t=0.1`}
                      preload="metadata"
                      muted
                      playsInline
                      tabIndex={-1}
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute inset-0 flex items-center justify-center text-white drop-shadow">
                      <IconPlay width={16} height={16} />
                    </span>
                  </>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={itemThumb(item)}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                )}
                {comparing && (selected || isB) ? (
                  <span className="absolute left-0 top-0 rounded-br bg-ink px-1 font-mono text-xs font-medium text-bg">
                    {selected ? "A" : "B"}
                  </span>
                ) : null}
              </button>
              <span className="tnum mt-0.5 block text-center font-mono text-xs text-ink-2">
                {number || "·"}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
