import { timelineView, type LiveJob } from "./timeline";

export type TimingRow = {
  label: string;
  /** null: etap był, ale nikt go nie zmierzył (np. panel był wtedy zamknięty). */
  ms: number | null;
  cached?: boolean;
};

/** Ile trwało skończone zadanie i co ile zajęło. Zmierzone wiersze sumują się do całości. */
export type JobTiming = {
  /** Od kliknięcia do wyniku; null, gdy ta przeglądarka nie widziała początku. */
  totalMs: number | null;
  rows: TimingRow[];
};

/** Kiedy laptop zaczął liczyć: zegar przeglądarki minus to, co już policzył. */
export function laptopStart(job: LiveJob): number | null {
  if (!job.state?.exact) return null;
  const done = Object.values(job.state.done).reduce<number>((a, ms) => a + (ms ?? 0), 0);
  return job.receivedAt - done - (job.state.running?.elapsedMs ?? 0);
}

/**
 * jobs: ostatni znany stan każdego zadania (długi film Wan ma ich kilka, po jednym na odcinek).
 * startedAt: kliknięcie; laptopAt: start pierwszego zadania.
 */
export function jobTiming(
  jobs: LiveJob[],
  expectedJobs: number,
  startedAt: number | null,
  laptopAt: number | null,
  endedAt: number
): JobTiming | null {
  const complete = jobs.length >= expectedJobs;
  const totalMs = startedAt === null ? null : Math.max(0, endedAt - startedAt);
  const rows = new Map<string, TimingRow>();
  let gaps = !complete;
  for (const job of jobs) {
    for (const s of timelineView(job, job.receivedAt).stages) {
      const cached = s.status === "cached";
      const ms = cached ? 0 : s.ms;
      if (ms === null) gaps = true;
      const row = rows.get(s.label);
      rows.set(s.label, {
        label: s.label,
        ms: row ? (row.ms === null || ms === null ? null : row.ms + ms) : ms,
        cached: cached && (row?.cached ?? true),
      });
    }
  }
  if (rows.size === 0) return totalMs === null ? null : { totalMs, rows: [] };
  const list = [...rows.values()];
  if (totalMs === null) return { totalMs, rows: list };

  const measured = list.reduce((a, r) => a + (r.ms ?? 0), 0);
  const wait = complete && laptopAt !== null ? Math.max(0, Math.min(laptopAt - startedAt!, totalMs - measured)) : null;
  if (wait !== null) list.unshift({ label: "Wysłanie i kolejka", ms: wait });
  else gaps = true;
  list.push({
    label: gaps
      ? "Reszta (niezmierzone)"
      : expectedJobs > 1
        ? "Przerwy i sklejanie"
        : "Odbiór wyniku",
    ms: Math.max(0, totalMs - measured - (wait ?? 0)),
  });
  return { totalMs, rows: list };
}
