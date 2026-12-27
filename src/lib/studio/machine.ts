import { getComfyUrlAsync } from "./config";

export type MachineStats = {
  at: number;
  cpu: { load: number | null; temp: number | null } | null;
  gpu: { load: number; temp: number; memUsedMb: number; memTotalMb: number } | null;
  /** Co umie worker: 2 = długie filmy (sklejanie partiami, kilka utworów). Starszy tego nie podaje. */
  film?: number;
};

const MAX_AGE_MS = 20_000;

/** Odczyt starszy niż 20 s to brak odczytu. Wiek liczymy zegarem laptopa (nagłówek Date). */
export function freshStats(stats: MachineStats, laptopNow: number): MachineStats | null {
  return laptopNow - stats.at <= MAX_AGE_MS && (stats.cpu || stats.gpu) ? stats : null;
}

/** Plik zapisuje co 3 s worker na laptopie (scripts/legion/aigen-queue-worker.py). */
export async function loadMachineStats(): Promise<MachineStats | null> {
  const base = (await getComfyUrlAsync()).replace(/\/$/, "");
  const res = await fetch(`${base}/userdata/aigen-machine.json`, {
    cache: "no-store",
    signal: AbortSignal.timeout(4_000),
  });
  if (!res.ok) return null;
  const laptopNow = Date.parse(res.headers.get("date") ?? "") || Date.now();
  return freshStats((await res.json()) as MachineStats, laptopNow);
}
