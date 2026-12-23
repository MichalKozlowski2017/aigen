/**
 * Prawdziwy postęp zadania: plan etapów z grafu ComfyUI, zmierzone zdarzenia
 * i czasy z poprzednich uruchomień. Procent rośnie tylko o pracę, której koniec
 * potwierdziło ComfyUI. Czego nie wiemy, zostaje null.
 */

export type StageId =
  | "models"
  | "start"
  | "expand"
  | "encode"
  | "sample"
  | "upscale"
  | "sample2"
  | "audio"
  | "decode"
  | "save";

export type PlanNode = { id: string; stage: StageId | null };

/** ms: cały węzeł; first: do końca 1. kroku; step: każdy następny krok. */
export type NodeEstimate = { ms: number; first?: number; step?: number };
export type Estimates = Record<string, NodeEstimate>;

export type RunningNode = {
  id: string;
  value: number;
  max: number;
  /** Ile już trwa; null, gdy podgląd dołączył w środku węzła. */
  elapsedMs: number | null;
  /** Od startu węzła do końca 1. kroku / ostatniego kroku. */
  firstMs: number | null;
  lastMs: number | null;
};

export type JobInit = { promptId: string; video: boolean; nodes: PlanNode[]; estimates: Estimates };

export type JobState = {
  promptId: string;
  /** Podgląd widział start zadania, więc wie też, co było w pamięci. */
  exact: boolean;
  cached: string[];
  done: Record<string, number | null>;
  running: RunningNode | null;
  ended: boolean;
};

type GraphNode = { class_type?: string; inputs?: Record<string, unknown> };
export type Graph = Record<string, GraphNode>;

const STAGE_ORDER: StageId[] = [
  "models", "start", "expand", "encode", "sample", "upscale", "sample2", "audio", "decode", "save",
];

function stageOf(cls: string): StageId | null {
  if (/^TextGenerate/.test(cls)) return "expand";
  if (/Loader/.test(cls)) return "models";
  if (/^CLIPTextEncode/.test(cls)) return "encode";
  if (/^(LoadImage|ResizeImageMaskNode|LTXVPreprocess|LTXVImgToVideoInplace|WanImageToVideo)$/.test(cls)) return "start";
  if (/^(KSampler|KSamplerAdvanced|SamplerCustom|SamplerCustomAdvanced)$/.test(cls)) return "sample";
  if (cls === "LTXVLatentUpsampler") return "upscale";
  if (cls === "LTXVAudioVAEDecode") return "audio";
  if (/^VAEDecode/.test(cls)) return "decode";
  if (/^(SaveImage|SaveVideo|CreateVideo|VHS_VideoCombine)$/.test(cls)) return "save";
  return null;
}

const isLink = (v: unknown, graph: Graph): v is [string, number] =>
  Array.isArray(v) && v.length === 2 && typeof v[0] === "string" && v[0] in graph;

/** Węzły, które ComfyUI naprawdę policzy, od pierwszych do ostatnich zależności. */
export function buildPlan(graph: Graph): PlanNode[] {
  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const node = graph[id]!;
    let inputs = Object.entries(node.inputs ?? {});
    if (node.class_type === "ComfySwitchNode") {
      // Przełącznik liczy tylko wybraną gałąź.
      const raw = node.inputs?.switch;
      const value = isLink(raw, graph) ? graph[raw[0]]?.inputs?.value : raw;
      if (typeof value === "boolean") {
        inputs = inputs.filter(([key]) => key !== (value ? "on_false" : "on_true"));
      }
    }
    for (const [, v] of inputs) if (isLink(v, graph)) visit(v[0]);
    order.push(id);
  };
  for (const [id, node] of Object.entries(graph)) {
    if (/^(Save|Preview|VHS_VideoCombine)/.test(node?.class_type ?? "")) visit(id);
  }
  let samplers = 0;
  return order.map((id) => {
    const stage = stageOf(graph[id]?.class_type ?? "");
    if (stage !== "sample") return { id, stage };
    samplers += 1;
    return { id, stage: samplers === 1 ? "sample" : "sample2" };
  });
}

/** Co wpływa na czas: model i ilość pikseli do policzenia. */
export function describeWork(graph: Graph): { model: string; size: string; work: number } {
  const nodes = Object.values(graph);
  const model = String(nodes.find((n) => n.class_type === "UNETLoader")?.inputs?.unet_name ?? "inne");
  const resolve = (v: unknown): number | null => {
    if (typeof v === "number") return v;
    if (!isLink(v, graph)) return null;
    const src = graph[v[0]]?.inputs ?? {};
    if (typeof src.value === "number") return src.value;
    const [a, b] = [src["values.a"], src["values.b"]].map((x) => (x === undefined ? null : resolve(x)));
    if (src.expression === "a") return a;
    if (src.expression === "a/2") return a === null ? null : a / 2;
    if (src.expression === "a * b + 1") return a === null || b === null ? null : a * b + 1;
    return null;
  };
  const canvas = nodes.find((n) => /^(Empty.*Latent(Image|Video)|WanImageToVideo)$/.test(n.class_type ?? ""))?.inputs ?? {};
  const [w, h, frames, batch] = ["width", "height", "length", "batch_size"].map((k) => resolve(canvas[k]) ?? 1);
  return { model, size: `${w}x${h}x${frames}x${batch}`, work: w! * h! * frames! * batch! };
}

type ComfyMessage = { type?: string; data?: Record<string, unknown> };
type Track = { value: number; max: number; since: number | null; firstAt: number | null; lastAt: number | null };
export type Sample = [ms: number, first?: number, step?: number];

/** Zbiera zdarzenia jednego zadania z ComfyUI. Czas podaje wywołujący. */
export class JobTracker {
  readonly promptId: string;
  exact = false;
  ended = false;
  succeeded = false;
  readonly samples: Record<string, Sample> = {};
  private seenState = false;
  private cached = new Set<string>();
  private done = new Map<string, number | null>();
  private running = new Map<string, Track>();

  constructor(promptId: string) {
    this.promptId = promptId;
  }

  handle(msg: ComfyMessage, now: number): boolean {
    const data = msg.data ?? {};
    switch (msg.type) {
      case "execution_start":
        this.exact = true;
        return true;
      case "execution_cached":
        for (const id of (data.nodes as unknown[]) ?? []) this.cached.add(String(id));
        return true;
      case "execution_success":
      case "execution_error":
      case "execution_interrupted":
        this.ended = true;
        this.succeeded = msg.type === "execution_success";
        return true;
      case "progress_state":
        this.onState((data.nodes as Record<string, { state?: string; value?: number; max?: number }>) ?? {}, now);
        return true;
      default:
        return false;
    }
  }

  private onState(nodes: Record<string, { state?: string; value?: number; max?: number }>, now: number) {
    const startKnown = this.exact || this.seenState;
    this.seenState = true;
    for (const id of this.running.keys()) if (!(id in nodes)) this.running.delete(id);
    for (const [id, node] of Object.entries(nodes)) {
      if (node.state === "running") {
        let track = this.running.get(id);
        if (!track) {
          track = { value: 0, max: 1, since: startKnown ? now : null, firstAt: null, lastAt: null };
          this.running.set(id, track);
          this.done.delete(id);
        }
        const value = Number(node.value ?? 0);
        if (value > track.value) {
          track.firstAt ??= track.value === 0 && value === 1 ? now : null;
          track.lastAt = now;
        }
        track.value = value;
        track.max = Number(node.max ?? 1);
      } else if (!this.done.has(id)) {
        const track = this.running.get(id);
        this.running.delete(id);
        const ms = track?.since != null ? now - track.since : null;
        this.done.set(id, ms);
        if (ms !== null && track) {
          const steps =
            track.firstAt !== null && track.lastAt !== null && track.max > 1
              ? ([track.firstAt - track.since!, (track.lastAt - track.firstAt) / (track.max - 1)] as const)
              : null;
          this.samples[id] = steps ? [ms, Math.round(steps[0]), Math.round(steps[1])] : [ms];
        }
      }
    }
  }

  /** Czy jest już co pokazać; po dołączeniu w trakcie czekamy na pierwsze zdarzenie. */
  get started(): boolean {
    return this.exact || this.seenState;
  }

  /** Chwila między węzłami: za moment ruszy następny. */
  get between(): boolean {
    return this.running.size === 0 && !this.ended;
  }

  snapshot(now: number): JobState {
    const [id, track] = [...this.running.entries()].at(-1) ?? [];
    const rel = (at: number | null) => (track?.since != null && at !== null ? at - track.since : null);
    return {
      promptId: this.promptId,
      exact: this.exact,
      ended: this.ended,
      cached: [...this.cached],
      done: Object.fromEntries([...this.done].filter(([key]) => !this.cached.has(key))),
      running:
        id && track
          ? { id, value: track.value, max: track.max, elapsedMs: rel(now), firstMs: rel(track.firstAt), lastMs: rel(track.lastAt) }
          : null,
    };
  }
}

export type LiveJob = JobInit & {
  state: JobState | null;
  /** Zegar przeglądarki: kiedy przyszedł stan i od kiedy trwa bieżący węzeł. */
  receivedAt: number;
  runningSince: number | null;
};

export function applyInit(prev: LiveJob | null, init: JobInit): LiveJob {
  return prev?.promptId === init.promptId
    ? { ...prev, ...init }
    : { ...init, state: null, receivedAt: 0, runningSince: null };
}

/** Łączy nowy stan z tym, co przeglądarka wiedziała przed zerwaniem połączenia. */
export function applyState(prev: LiveJob, next: JobState, now: number): LiveJob {
  if (prev.promptId !== next.promptId) return prev;
  const old = prev.state;
  const done = { ...next.done };
  for (const [id, ms] of Object.entries(old?.done ?? {})) done[id] ??= ms;
  const wasRunning = old?.running?.id;
  if (wasRunning && wasRunning in done && done[wasRunning] === null && prev.runningSince !== null) {
    done[wasRunning] = now - prev.runningSince;
  }
  const running = next.running;
  if (running) delete done[running.id];
  const same = running && running.id === wasRunning;
  return {
    ...prev,
    state: {
      ...next,
      exact: next.exact || Boolean(old?.exact),
      cached: next.cached.length > 0 ? next.cached : (old?.cached ?? []),
      done,
    },
    receivedAt: now,
    runningSince: !running
      ? null
      : running.elapsedMs !== null
        ? now - running.elapsedMs
        : same
          ? prev.runningSince
          : null,
  };
}

export type StageView = {
  id: StageId;
  label: string;
  status: "done" | "active" | "todo" | "cached";
  /** Zmierzony czas (dla trwającego: do teraz). */
  ms: number | null;
  /** Ile zajmował poprzednio. */
  typicalMs: number | null;
  step: number | null;
  stepMax: number | null;
  /** Część etapu potwierdzona przez ComfyUI (0–1). */
  confirmed: number;
  /** Dokąd etap powinien dojść według czasu (0–1); null, gdy nie ma pomiarów. */
  expected: number | null;
};

export type TimelineView = {
  /** Laptop już liczy (przyszło pierwsze zdarzenie). */
  started: boolean;
  stages: StageView[];
  active: StageView | null;
  /** Procent potwierdzonej pracy; null, gdy nie ma z czego go policzyć. */
  percent: number | null;
  remainingMs: number | null;
  /** Cały czas według poprzednich uruchomień. */
  totalMs: number | null;
  /** Bieżący etap trwa dłużej niż zwykle. */
  late: boolean;
};

function stageLabel(id: StageId, video: boolean, twoPasses: boolean, hasUpscale: boolean): string {
  switch (id) {
    case "models": return "Wczytanie modeli";
    case "start": return "Obraz startowy";
    case "expand": return "Rozwinięcie opisu";
    case "encode": return "Odczytanie opisu";
    case "sample":
      if (!twoPasses) return video ? "Tworzenie filmu" : "Tworzenie obrazu";
      return hasUpscale ? "Szkic filmu" : "Ruch i kompozycja";
    case "upscale": return "Powiększenie 2×";
    case "sample2": return hasUpscale ? "Pełna rozdzielczość" : "Szczegóły";
    case "audio": return "Dźwięk";
    case "decode": return video ? "Zamiana na klatki" : "Zamiana na piksele";
    case "save": return "Zapis pliku";
  }
}

const isSampler = (stage: StageId | null) => stage === "sample" || stage === "sample2";

/** Ile zostało bieżącemu węzłowi i jaka jego część jest potwierdzona. */
function runningProgress(
  run: RunningNode,
  stage: StageId | null,
  est: NodeEstimate | undefined,
  elapsed: number | null
): { left: number | null; fraction: number; expected: number | null; late: boolean } {
  const k = run.value;
  const n = run.max;
  if (isSampler(stage) && n > 1) {
    const measured =
      k >= 2 && run.firstMs !== null && run.lastMs !== null ? (run.lastMs - run.firstMs) / (k - 1) : null;
    const step = measured ?? est?.step ?? null;
    const first = run.firstMs ?? est?.first ?? step;
    if (step === null || first === null) return { left: null, fraction: k / n, expected: null, late: false };
    const total = first + (n - 1) * step;
    const fraction = k < 1 ? 0 : (first + (k - 1) * step) / total;
    if (elapsed === null) return { left: total * (1 - fraction), fraction, expected: fraction, late: false };
    const since = k < 1 ? elapsed : run.lastMs !== null ? elapsed - run.lastMs : 0;
    const now = k >= n ? 0 : k < 1 ? first : step;
    return {
      left: Math.max(0, now - since) + Math.max(0, n - Math.max(k, 0) - 1) * step,
      fraction,
      // Szacunek nigdy nie wyprzedza kroku, którego ComfyUI jeszcze nie potwierdziło.
      expected: fraction + (Math.min(since, now * 0.95) / total),
      late: since > now * 1.5 + 2000,
    };
  }
  if (!est) return { left: null, fraction: 0, expected: null, late: false };
  return {
    left: elapsed === null ? est.ms : Math.max(0, est.ms - elapsed),
    fraction: 0,
    expected: elapsed === null || est.ms <= 0 ? null : Math.min(0.95, elapsed / est.ms),
    late: elapsed !== null && elapsed > est.ms * 1.5 + 2000,
  };
}

export function timelineView(job: LiveJob, now: number): TimelineView {
  const { nodes, estimates, state } = job;
  const cached = new Set(state?.cached ?? []);
  const done = state?.done ?? {};
  const running = state?.running ?? null;
  const elapsed = running && job.runningSince !== null ? Math.max(0, now - job.runningSince) : null;
  const twoPasses = nodes.some((n) => n.stage === "sample2");
  const hasUpscale = nodes.some((n) => n.stage === "upscale");

  let total: number | null = 0;
  let confirmed = 0;
  let left: number | null = 0;
  let late = false;
  let current: ReturnType<typeof runningProgress> | null = null;
  for (const node of nodes) {
    if (cached.has(node.id)) continue;
    const est = estimates[node.id];
    const isRunning = running?.id === node.id;
    // Drobne węzły bez etapu trwają milisekundy.
    if (!est && node.stage) total = null;
    if (total !== null) total += est?.ms ?? 0;
    if (node.id in done) {
      confirmed += est?.ms ?? 0;
    } else if (isRunning) {
      const p = runningProgress(running, node.stage, est, elapsed);
      current = p;
      confirmed += (est?.ms ?? 0) * p.fraction;
      late = p.late;
      if (p.left === null && node.stage) left = null;
      else if (left !== null) left += p.left ?? 0;
    } else if (!est && node.stage) {
      left = null;
    } else if (left !== null) {
      left += est?.ms ?? 0;
    }
  }

  const stages: StageView[] = [];
  for (const id of STAGE_ORDER) {
    const own = nodes.filter((n) => n.stage === id);
    if (own.length === 0) continue;
    const live = own.filter((n) => !cached.has(n.id));
    const active = own.find((n) => n.id === running?.id);
    const finished = live.filter((n) => n.id in done);
    const known = finished.map((n) => done[n.id]).filter((ms): ms is number => ms != null);
    const typical = live.map((n) => estimates[n.id]?.ms);
    const status = active
      ? "active"
      : live.length === 0
        ? "cached"
        : finished.length === live.length
          ? "done"
          : "todo";
    const spent = known.reduce((a, b) => a + b, 0) + (active ? (elapsed ?? 0) : 0);
    // Etap z kilku węzłów: każdy waży tyle, ile zwykle trwa.
    const typicalMs = typical.every((ms) => ms !== undefined)
      ? typical.reduce<number>((a, b) => a + b!, 0)
      : null;
    const share = (node: PlanNode) =>
      typicalMs ? (estimates[node.id]?.ms ?? 0) / typicalMs : 1 / live.length;
    const before = finished.reduce((a, n) => a + share(n), 0);
    const complete = status === "done" || status === "cached";
    stages.push({
      id,
      label: stageLabel(id, job.video, twoPasses, hasUpscale),
      status,
      ms:
        status === "todo" || status === "cached" || known.length < finished.length || (active && elapsed === null)
          ? null
          : spent,
      typicalMs,
      step: active && isSampler(id) && running!.max > 1 ? running!.value : null,
      stepMax: active && isSampler(id) && running!.max > 1 ? running!.max : null,
      confirmed: complete ? 1 : Math.min(1, before + (active ? share(active) * (current?.fraction ?? 0) : 0)),
      expected:
        active && current?.expected != null ? Math.min(1, before + share(active) * current.expected) : null,
    });
  }

  const ended = Boolean(state?.ended);
  return {
    started: state !== null,
    stages,
    active: stages.find((s) => s.status === "active") ?? null,
    percent: ended
      ? 100
      : state?.exact && total !== null && total > 0
        ? Math.min(99, Math.floor((confirmed / total) * 100))
        : null,
    remainingMs: ended ? 0 : left,
    totalMs: total,
    late,
  };
}
