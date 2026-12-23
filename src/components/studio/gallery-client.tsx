"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GalleryItem, Recipe } from "@/lib/studio/types";
import { pageForKind, sendHandoff } from "./create/handoff";
import { downloadMedia, galleryToStudioItem, itemUrl, type StudioItem } from "./create/media";
import { Viewer } from "./create/viewer";
import { Segmented } from "./ui/controls";
import { IconPlay } from "./ui/icons";

const PAGE = 60;
/** Serwer nie przyjmuje większego przesunięcia. */
const MAX_OFFSET = 500;
const MONTHS = [
  "stycznia",
  "lutego",
  "marca",
  "kwietnia",
  "maja",
  "czerwca",
  "lipca",
  "sierpnia",
  "września",
  "października",
  "listopada",
  "grudnia",
];

/**
 * Dzień w czasie polskim jako „2026-12-23”. Stała strefa i własne nazwy miesięcy:
 * serwer i przeglądarka muszą dać identyczny tekst (inaczej React zgłasza błąd #418).
 */
const DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Warsaw",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function dayKey(ms: number): string {
  return DAY.format(new Date(ms));
}

function dayLabel(key: string, todayKey: string, yesterdayKey: string): string {
  if (key === todayKey) return "Dziś";
  if (key === yesterdayKey) return "Wczoraj";
  const [year, month, day] = key.split("-").map(Number) as [number, number, number];
  const sameYear = todayKey.startsWith(`${year}-`);
  return `${day} ${MONTHS[month - 1]}${sameYear ? "" : ` ${year}`}`;
}

/** Kadr filmu: wczytujemy sam początek pliku, i to dopiero gdy kafelek wchodzi w ekran. */
function VideoTile({ url }: { url: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === "undefined") {
      const id = window.setTimeout(() => setNear(true), 0);
      return () => window.clearTimeout(id);
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "200px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  return (
    <div ref={ref} className="relative h-full w-full">
      {near ? (
        <video
          src={`${url}#t=0.1`}
          preload="metadata"
          muted
          playsInline
          tabIndex={-1}
          className="h-full w-full object-cover"
        />
      ) : null}
      <span className="absolute bottom-1.5 left-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white">
        <IconPlay width={12} height={12} />
      </span>
    </div>
  );
}

type Kind = "all" | "image" | "video";

export function GalleryClient({
  initialItems,
  initialTotal,
  configured,
  message,
  nowMs,
}: {
  initialItems: GalleryItem[];
  initialTotal: number;
  configured: boolean;
  message: string | null;
  /** Czas serwera: „Dziś” i „Wczoraj” liczymy od niego, tak samo po obu stronach. */
  nowMs: number;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<Kind>("all");
  const [items, setItems] = useState(initialItems);
  const [total, setTotal] = useState(initialTotal);
  const [busy, setBusy] = useState<"more" | "refresh" | "kind" | null>(null);
  const [error, setError] = useState<string | null>(configured ? null : message);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(
    async (nextKind: Kind, offset: number, mode: "more" | "refresh" | "kind") => {
      setBusy(mode);
      setError(null);
      try {
        const q = new URLSearchParams({
          kind: nextKind,
          limit: String(PAGE),
          offset: String(offset),
        });
        if (mode === "refresh") q.set("refresh", "1");
        const res = await fetch(`/api/gallery?${q.toString()}`);
        const data = (await res.json()) as {
          ok?: boolean;
          items?: GalleryItem[];
          total?: number;
        };
        if (!data.ok) throw new Error("gallery");
        const fresh = data.items ?? [];
        setItems((prev) => {
          if (offset === 0) return fresh;
          const ids = new Set(prev.map((i) => i.id));
          return [...prev, ...fresh.filter((i) => !ids.has(i.id))];
        });
        setTotal(typeof data.total === "number" ? data.total : fresh.length);
        setKind(nextKind);
      } catch {
        setError("Nie udało się wczytać galerii. Sprawdź, czy laptop odpowiada, i spróbuj ponownie.");
      } finally {
        setBusy(null);
      }
    },
    []
  );

  const studioItems = useMemo(
    () => items.map(galleryToStudioItem).filter((i): i is StudioItem => i !== null),
    [items]
  );

  const groups = useMemo(() => {
    const out: { key: string; items: StudioItem[] }[] = [];
    for (const item of studioItems) {
      const key = dayKey(item.finishedAt ?? 0);
      const last = out[out.length - 1];
      if (last && last.key === key) last.items.push(item);
      else out.push({ key, items: [item] });
    }
    return out;
  }, [studioItems]);

  const todayKey = dayKey(nowMs);
  const yesterdayKey = dayKey(nowMs - 24 * 60 * 60 * 1000);
  const openIndex = openId ? studioItems.findIndex((i) => i.id === openId) : -1;
  const canLoadMore = items.length < total && items.length < MAX_OFFSET + PAGE;

  function hand(recipe: Recipe, mode: "fill" | "same" | "new") {
    sendHandoff({ t: "recipe", recipe, mode });
    router.push(pageForKind(recipe.kind));
  }

  return (
    <div className="space-y-6 px-3 py-5 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex items-baseline gap-3">
          <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">Galeria</h1>
          {total > 0 ? (
            <p className="tnum text-sm text-ink-2">
              {items.length < total ? `${items.length} z ${total}` : total}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <Segmented
            label="Pokaż"
            value={kind}
            onChange={(next) => void load(next, 0, "kind")}
            options={[
              { id: "all", label: "Wszystko" },
              { id: "image", label: "Obrazy" },
              { id: "video", label: "Filmy" },
            ]}
            className="w-64 max-w-full"
          />
          <button
            type="button"
            onClick={() => void load(kind, 0, "refresh")}
            disabled={busy !== null}
            className="btn btn-quiet px-2.5 text-ink-2"
          >
            {busy === "refresh" ? "Odświeżam…" : "Odśwież"}
          </button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          {error}
        </p>
      ) : null}

      {studioItems.length === 0 && !error && busy === null ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-line-strong px-6 py-16 text-center">
          <p className="text-sm text-ink-2">
            {kind === "video"
              ? "Nie ma tu jeszcze filmów."
              : kind === "image"
                ? "Nie ma tu jeszcze obrazów."
                : "Tu pojawią się Twoje obrazy i filmy."}
          </p>
          <Link href={kind === "video" ? "/video" : "/generate"} className="btn">
            {kind === "video" ? "Zrób film" : "Zrób obraz"}
          </Link>
        </div>
      ) : null}

      <div className={busy === "kind" ? "opacity-60 transition-opacity" : "transition-opacity"}>
        {groups.map((group) => (
          <section key={group.key} aria-label={dayLabel(group.key, todayKey, yesterdayKey)} className="mb-6">
            <h2 className="sticky top-12 z-10 -mx-3 bg-veil px-3 py-2 text-sm font-medium backdrop-blur-md sm:-mx-6 sm:px-6">
              {dayLabel(group.key, todayKey, yesterdayKey)}
              <span className="tnum ml-2 font-normal text-ink-2">{group.items.length}</span>
            </h2>
            <ul className="grid grid-cols-3 gap-1 sm:grid-cols-4 sm:gap-1.5 lg:grid-cols-5 xl:grid-cols-6">
              {group.items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => setOpenId(item.id)}
                    aria-label={`${item.kind === "video" ? "Film" : "Obraz"} ${item.ref.filename}. Otwórz`}
                    className="block aspect-square w-full overflow-hidden rounded-sm bg-surface"
                  >
                    {item.kind === "video" ? (
                      <VideoTile url={itemUrl(item)} />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={item.thumb ?? itemUrl(item)}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover transition-opacity hover:opacity-85"
                      />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {canLoadMore ? (
        <div className="flex justify-center pb-4">
          <button
            type="button"
            onClick={() => void load(kind, items.length, "more")}
            disabled={busy !== null}
            className="btn min-w-48"
          >
            {busy === "more" ? "Wczytuję…" : `Pokaż więcej (zostało ${total - items.length})`}
          </button>
        </div>
      ) : null}

      <Viewer
        items={studioItems}
        index={openIndex >= 0 ? openIndex : null}
        onIndex={(i) => setOpenId(studioItems[i]?.id ?? null)}
        onClose={() => setOpenId(null)}
        lazyRecipes
        actions={{
          onVariant: (_item, recipe) => hand(recipe, "new"),
          onRepeat: (_item, recipe) => hand(recipe, "same"),
          onUse: (_item, recipe) => hand(recipe, "fill"),
          onMakeVideo: (item) => {
            sendHandoff({ t: "start", ref: item.ref, url: itemUrl(item) });
            router.push("/video");
          },
          onDownload: (item) => {
            downloadMedia(itemUrl(item), item.ref.filename).catch(() =>
              setError("Nie udało się pobrać pliku.")
            );
          },
        }}
      />
    </div>
  );
}
