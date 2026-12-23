"use client";

import { useCallback, useEffect, useState } from "react";
import type { RecentJob } from "@/lib/studio/recent-jobs";
import { toStudioItem, type StudioItem } from "./media";

type State = {
  items: StudioItem[];
  active: RecentJob[];
  loaded: boolean;
};

function jobsToItems(jobs: RecentJob[], kind: "image" | "video"): StudioItem[] {
  const items: StudioItem[] = [];
  const seen = new Set<string>();
  for (const job of jobs) {
    if (job.status !== "completed") continue;
    for (const output of job.outputs) {
      const item = toStudioItem(output, job.recipe, { finishedAt: job.finishedAt });
      if (!item || item.kind !== kind || seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
  }
  return items;
}

/** Ostatnie wyniki (pasek pod podglądem) i zadania, które jeszcze trwają. */
export function useRecent(kind: "image" | "video") {
  const [state, setState] = useState<State>({ items: [], active: [], loaded: false });

  const refresh = useCallback(async (): Promise<RecentJob[] | null> => {
    try {
      const res = await fetch("/api/jobs/recent", { cache: "no-store" });
      const data = (await res.json()) as { ok?: boolean; jobs?: RecentJob[] };
      if (!data.ok || !data.jobs) throw new Error("recent");
      const fresh = jobsToItems(data.jobs, kind);
      const active = data.jobs.filter((j) => j.status === "queued" || j.status === "running");
      setState((prev) => {
        // Wyniki z tej sesji (także długie filmy, których serwer tu nie zwraca) zostają.
        const freshIds = new Set(fresh.map((i) => i.id));
        const local = prev.items.filter((i) => !freshIds.has(i.id));
        const enriched = fresh.map((item) => {
          const old = prev.items.find((p) => p.id === item.id);
          return old?.expandedPrompt ? { ...item, expandedPrompt: old.expandedPrompt } : item;
        });
        const items = [...local, ...enriched].sort(
          (x, y) => (y.finishedAt ?? 0) - (x.finishedAt ?? 0)
        );
        return { items, active, loaded: true };
      });
      return active;
    } catch {
      setState((prev) => ({ ...prev, loaded: true }));
      return null;
    }
  }, [kind]);

  useEffect(() => {
    const id = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(id);
  }, [refresh]);

  const addFront = useCallback((added: StudioItem[]) => {
    setState((prev) => {
      const ids = new Set(added.map((i) => i.id));
      return { ...prev, items: [...added, ...prev.items.filter((i) => !ids.has(i.id))] };
    });
  }, []);

  return { ...state, refresh, addFront };
}
