"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Pierwsza klatka filmu jako miniatura.
 *
 * Laptop zawiesza oddawanie plików, gdy przeglądarka przerwie pobieranie filmu
 * w połowie (pośrednik /api/comfy-view nie zamyka wtedy połączenia). Dlatego:
 *  - najpierw pytamy o rozmiar (jeden bajt), duże filmy zostają bez klatki,
 *  - mały film pobieramy do końca, nigdy nie przerywamy,
 *  - najwyżej dwa naraz, a gotową klatkę pamiętamy w przeglądarce.
 */
const SLOTS = 2;
const MAX_BYTES = 16 * 1024 * 1024;
const FRAME_WIDTH = 360;
const STORE_KEY = "aigen.videoFrames";
const STORE_MAX = 120;

let active = 0;
const waiting: Array<() => void> = [];
const inFlight = new Map<string, Promise<string | null>>();
let frames: Map<string, string> | null = null;

function store(): Map<string, string> {
  if (frames) return frames;
  frames = new Map();
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    const data = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    for (const [k, v] of Object.entries(data)) if (typeof v === "string") frames.set(k, v);
  } catch {
    /* pusta pamięć */
  }
  return frames;
}

function remember(key: string, data: string) {
  const map = store();
  map.delete(key);
  map.set(key, data);
  while (map.size > STORE_MAX) map.delete(map.keys().next().value as string);
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(map)));
  } catch {
    /* brak miejsca: klatka zostaje tylko do zamknięcia karty */
  }
}

function withSlot<T>(job: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      active += 1;
      job()
        .then(resolve, reject)
        .finally(() => {
          active -= 1;
          waiting.shift()?.();
        });
    };
    if (active < SLOTS) run();
    else waiting.push(run);
  });
}

function drawFirstFrame(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(blob);
    const video = document.createElement("video");
    let settled = false;
    const finish = (data: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(guard);
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(objectUrl);
      resolve(data);
    };
    const draw = () => {
      const w = video.videoWidth;
      const h = video.videoHeight;
      if (!w || !h) return finish(null);
      const scale = Math.min(1, FRAME_WIDTH / w);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return finish(null);
      try {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        finish(canvas.toDataURL("image/webp", 0.7));
      } catch {
        finish(null);
      }
    };
    const guard = window.setTimeout(() => finish(null), 8000);
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.onloadeddata = () => {
      video.currentTime = Math.min(0.1, (video.duration || 1) / 2);
    };
    video.onseeked = draw;
    video.onerror = () => finish(null);
    video.src = objectUrl;
  });
}

async function fetchFrame(url: string): Promise<string | null> {
  const probe = await fetch(url, { headers: { Range: "bytes=0-0" } });
  let blob: Blob | null = null;
  if (probe.status === 206) {
    await probe.arrayBuffer();
    const total = Number(/\/(\d+)\s*$/.exec(probe.headers.get("content-range") ?? "")?.[1]);
    if (!Number.isFinite(total) || total > MAX_BYTES) return null;
  } else if (probe.ok) {
    // Bez obsługi zakresów dostaliśmy cały plik: doczytujemy go do końca.
    blob = await probe.blob();
  } else {
    return null;
  }
  if (!blob) {
    const res = await fetch(url);
    if (!res.ok) return null;
    blob = await res.blob();
  }
  return drawFirstFrame(new Blob([blob], { type: "video/mp4" }));
}

function loadFrame(url: string): Promise<string | null> {
  const known = store().get(url);
  if (known) return Promise.resolve(known);
  let job = inFlight.get(url);
  if (!job) {
    job = withSlot(() => fetchFrame(url))
      .catch(() => null)
      .then((data) => {
        if (data) remember(url, data);
        inFlight.delete(url);
        return data;
      });
    inFlight.set(url, job);
  }
  return job;
}

export function VideoFrame({ url, className = "" }: { url: string; className?: string }) {
  const box = useRef<HTMLSpanElement | null>(null);
  const [frame, setFrame] = useState<string | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let alive = true;
    const start = () => {
      void loadFrame(url).then((data) => {
        if (alive && data) setFrame(data);
      });
    };
    if (typeof IntersectionObserver === "undefined") {
      start();
      return () => {
        alive = false;
      };
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          start();
        }
      },
      { rootMargin: "200px" }
    );
    io.observe(el);
    return () => {
      alive = false;
      io.disconnect();
    };
  }, [url]);

  return (
    <span ref={box} className={`block h-full w-full ${className}`}>
      {frame ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={frame} alt="" decoding="async" className="anim-fade h-full w-full object-cover" />
      ) : null}
    </span>
  );
}
