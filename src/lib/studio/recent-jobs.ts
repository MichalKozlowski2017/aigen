import {
  extractOutputs,
  getHistory,
  getQueue,
  parseHistoryProgress,
  type JobStatus,
} from "./comfy-client";
import { loadGalleryIndex, recordGalleryOutputs } from "./gallery-index";
import { parseRecipe } from "./recipe";
import type { Recipe } from "./types";

const HISTORY_ITEMS = 40;

export type RecentJob = {
  promptId: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  recipe: Recipe | null;
  outputs: JobStatus["outputs"];
  startedAt: number | null;
  finishedAt: number | null;
};

function recipeOf(row: unknown): Recipe | null {
  const extra = Array.isArray(row) ? row[3] : null;
  return parseRecipe(
    (extra as { extra_pnginfo?: { aigen?: unknown } } | null)?.extra_pnginfo?.aigen
  );
}

/** Zadania panelu: kolejka i ostatnie z /history, od najnowszego. */
export async function listRecentJobs(): Promise<RecentJob[]> {
  const [queue, history] = await Promise.all([
    getQueue() as Promise<{ queue_running?: unknown[][]; queue_pending?: unknown[][] }>,
    getHistory(undefined, HISTORY_ITEMS) as Promise<Record<string, unknown>>,
  ]);
  const jobs: RecentJob[] = [];
  const live = (rows: unknown[][] | undefined, status: "queued" | "running") => {
    for (const row of rows ?? []) {
      const recipe = recipeOf(row);
      if (!recipe) continue;
      jobs.push({
        promptId: String(row[1]),
        status,
        recipe,
        outputs: [],
        startedAt: null,
        finishedAt: null,
      });
    }
  };
  live(queue.queue_pending, "queued");
  jobs.reverse();
  live(queue.queue_running, "running");

  const done: RecentJob[] = [];
  for (const [promptId, entry] of Object.entries(history)) {
    const recipe = recipeOf((entry as { prompt?: unknown }).prompt);
    const outputs = extractOutputs(entry).filter((o) => o.type === "output");
    // Zadania sprzed wprowadzenia przepisu poznajemy po nazwie pliku.
    const legacy = outputs.some(
      (o) => o.subfolder === "studio" && /^(txt2img|video-ltx)/.test(o.filename)
    );
    if (!recipe && !legacy) continue;
    const parsed = parseHistoryProgress(entry);
    done.push({
      promptId,
      status: parsed.cancelled ? "cancelled" : parsed.failed ? "failed" : "completed",
      recipe,
      outputs,
      startedAt: parsed.executionStartMs,
      finishedAt: parsed.executionEndMs,
    });
  }
  done.sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
  return [...jobs, ...done];
}

/**
 * Dopisuje do indeksu galerii gotowe pliki, których tam brakuje. Bez tego wynik
 * ginął, gdy przeglądarka nie doczekała końca zadania.
 */
export async function syncJobsToGallery(jobs: RecentJob[]): Promise<void> {
  const known = new Set(
    (await loadGalleryIndex()).map((e) => `${e.subfolder}/${e.filename}`)
  );
  const missing = jobs
    .filter((job) => job.status === "completed")
    .flatMap((job) =>
      job.outputs
        .filter((o) => !known.has(`${o.subfolder}/${o.filename}`))
        .map((o) => ({ ...o, mtimeMs: job.finishedAt ?? Date.now() }))
    );
  if (missing.length > 0) await recordGalleryOutputs(missing);
}
