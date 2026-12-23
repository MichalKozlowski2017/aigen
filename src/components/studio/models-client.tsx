"use client";

import { useCallback, useEffect, useState } from "react";
import type { DownloadJob, ModelLibraryItem } from "@/lib/studio/types";

/** Pięć modeli panelu; każdy składa się z kilku plików. */
const GROUPS: { id: string; label: string; note: string; has: (id: string) => boolean }[] = [
  {
    id: "flux3",
    label: "FLUX 3 Klein",
    note: "Obraz, domyślny",
    has: (id) => id.startsWith("flux3-") || id === "flux2-vae",
  },
  { id: "moss", label: "MOSS-Image", note: "Obraz", has: (id) => id.startsWith("moss-") },
  { id: "flux2", label: "Flux.2 Dev", note: "Obraz", has: (id) => id.startsWith("flux2-") },
  { id: "ltx", label: "LTX-2.5", note: "Wideo, domyślny", has: (id) => id.startsWith("ltx25-") },
  {
    id: "wan",
    label: "Wan 2.2",
    note: "Wideo",
    has: (id) => id.startsWith("wan") || id.startsWith("realesrgan"),
  },
];

const FILE_STATUS: Record<ModelLibraryItem["status"], string> = {
  ready: "jest",
  missing: "brak",
  downloading: "pobieranie",
  error: "błąd",
};

export function ModelsClient({
  initialItems,
  configured,
  downloadsEnabled = false,
}: {
  initialItems: ModelLibraryItem[];
  configured: boolean;
  downloadsEnabled?: boolean;
}) {
  const [items, setItems] = useState(initialItems);
  const [ok, setOk] = useState(configured);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [jobs, setJobs] = useState<Record<string, DownloadJob>>({});
  const [canDownload, setCanDownload] = useState(downloadsEnabled);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/models");
      const data = await res.json();
      if (data.ok) {
        setItems(data.items ?? []);
        setOk(Boolean(data.configured ?? true));
        setCanDownload(Boolean(data.downloadsEnabled));
        setError(null);
      } else {
        setError("Nie udało się sprawdzić modeli.");
      }
    } catch {
      setError("Brak połączenia. Spróbuj ponownie.");
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const downloading = items.filter((i) => i.status === "downloading" && i.downloadJobId);
    if (downloading.length === 0) return;
    const timer = window.setInterval(async () => {
      for (const item of downloading) {
        if (!item.downloadJobId) continue;
        const res = await fetch(`/api/models/download/${encodeURIComponent(item.downloadJobId)}`);
        const data = await res.json();
        if (data.ok && data.job) {
          setJobs((prev) => ({ ...prev, [data.job.id]: data.job }));
          if (data.job.status === "done" || data.job.status === "error") {
            await refresh();
          }
        }
      }
    }, 1200);
    return () => window.clearInterval(timer);
  }, [items, refresh]);

  async function startDownload(modelId: string) {
    setBusyId(modelId);
    setError(null);
    try {
      const res = await fetch("/api/models/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ modelId }),
      });
      const data = await res.json();
      if (data.ok && data.job) {
        setJobs((prev) => ({ ...prev, [data.job.id]: data.job }));
        await refresh();
      } else {
        setError(data.error ?? "Nie udało się rozpocząć pobierania.");
      }
    } catch {
      setError("Brak połączenia. Spróbuj ponownie.");
    } finally {
      setBusyId(null);
    }
  }

  const grouped = GROUPS.map((group) => ({
    ...group,
    files: items.filter((item) => group.has(item.id)),
  })).filter((group) => group.files.length > 0);
  const known = new Set(grouped.flatMap((g) => g.files.map((f) => f.id)));
  const other = items.filter((item) => !known.has(item.id));
  if (other.length > 0) {
    grouped.push({ id: "other", label: "Dodatki", note: "", has: () => false, files: other });
  }

  return (
    <div className="space-y-3">
      {!ok ? (
        <p className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          Laptop nie odpowiada, więc nie wiem, które modele są na miejscu.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}

      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {grouped.map((group) => {
          const ready = group.files.filter((f) => f.status === "ready").length;
          const downloading = group.files.some((f) => f.status === "downloading");
          const complete = ready === group.files.length;
          const state = !ok
            ? "nie wiadomo"
            : downloading
              ? "pobieranie"
              : complete
                ? "gotowy"
                : `brakuje ${group.files.length - ready} z ${group.files.length} plików`;
          return (
            <li key={group.id}>
              <details className="group">
                <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-2 [&::-webkit-details-marker]:hidden">
                  <span
                    aria-hidden
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      !ok ? "bg-line-strong" : complete ? "bg-ok" : "bg-warn"
                    }`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{group.label}</span>
                    {group.note ? (
                      <span className="block text-xs text-ink-2">{group.note}</span>
                    ) : null}
                  </span>
                  <span className={`text-sm ${complete || !ok ? "text-ink-2" : "text-warn"}`}>
                    {state}
                  </span>
                  <span aria-hidden className="text-ink-2 transition-transform group-open:rotate-90">
                    ›
                  </span>
                </summary>
                <ul className="space-y-3 border-t border-line px-4 py-3">
                  {group.files.map((file) => {
                    const job = (file.downloadJobId && jobs[file.downloadJobId]) || undefined;
                    return (
                      <li key={file.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <div className="min-w-0 flex-1 basis-60">
                          <p className="text-sm">{file.name}</p>
                          <p className="break-all font-mono text-xs text-ink-2">
                            {file.filename} · {file.sizeHint}
                          </p>
                          {file.status === "downloading" && job?.percent != null ? (
                            <div
                              role="progressbar"
                              aria-label={`Pobieranie: ${file.name}`}
                              aria-valuenow={job.percent}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              className="mt-1.5 h-1 max-w-xs overflow-hidden rounded-full bg-line"
                            >
                              <div
                                className="h-full origin-left bg-ink transition-transform"
                                style={{ transform: `scaleX(${job.percent / 100})` }}
                              />
                            </div>
                          ) : null}
                          {file.status === "error" && file.error ? (
                            <p className="text-xs text-danger">{file.error}</p>
                          ) : null}
                        </div>
                        <span
                          className={`text-sm ${
                            file.status === "ready"
                              ? "text-ink-2"
                              : file.status === "error"
                                ? "text-danger"
                                : "text-warn"
                          }`}
                        >
                          {ok ? FILE_STATUS[file.status] : "?"}
                        </span>
                        {file.status !== "ready" && canDownload ? (
                          <button
                            type="button"
                            disabled={busyId === file.id || file.status === "downloading"}
                            onClick={() => void startDownload(file.id)}
                            className="btn"
                          >
                            Pobierz
                          </button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </details>
            </li>
          );
        })}
      </ul>

      <button type="button" onClick={() => void refresh()} disabled={refreshing} className="btn">
        {refreshing ? "Sprawdzam…" : "Sprawdź ponownie"}
      </button>
    </div>
  );
}
