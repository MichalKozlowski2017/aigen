"use client";

import { useState } from "react";
import {
  IconClose,
  IconCompare,
  IconDice,
  IconDownload,
  IconExpand,
  IconFilm,
  IconLock,
  IconRepeat,
  IconUse,
} from "../ui/icons";
import {
  formatDuration,
  formatElapsed,
  formatExact,
  itemUrl,
  readTiming,
  recipeFacts,
  styleLabels,
  type StudioItem,
} from "./media";
import type { JobTiming } from "@/lib/studio/job-timing";
import type { StageView, TimelineView } from "@/lib/studio/timeline";
import { phaseLabel, remainingLabel, type Run } from "./use-job-runner";

/** Ramka w zadanych proporcjach, wpisana w dostępne miejsce (klasa .fit-frame). */
export function fitStyle(ratio: number): React.CSSProperties {
  return { "--r": String(ratio) } as React.CSSProperties;
}

const MEDIA = "anim-fade max-h-[54dvh] max-w-full rounded-sm lg:max-h-full";

function Media({
  item,
  onOpen,
  label,
}: {
  item: StudioItem;
  onOpen: () => void;
  label: string;
}) {
  if (item.kind === "video") {
    return (
      <video
        key={item.id}
        src={itemUrl(item)}
        controls
        playsInline
        loop
        preload="metadata"
        aria-label={label}
        width={item.recipe?.width}
        height={item.recipe?.height}
        className={`${MEDIA} h-auto w-auto bg-stage`}
      />
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${label}. Powiększ`}
      className="flex max-h-full max-w-full cursor-zoom-in"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        key={item.id}
        src={itemUrl(item)}
        alt=""
        decoding="async"
        width={item.recipe?.width}
        height={item.recipe?.height}
        className={`${MEDIA} h-auto w-auto object-contain`}
      />
    </button>
  );
}

/** Papier w kuwecie: ramka w proporcjach przyszłego obrazu i postęp w jej środku. */
function Developing({
  run,
  view,
  elapsedMs,
  ratio,
  backdrop,
}: {
  run: Run;
  view: TimelineView | null;
  elapsedMs: number;
  ratio: number;
  backdrop?: React.ReactNode;
}) {
  const percent = view?.percent ?? null;
  const remaining = remainingLabel(view);
  return (
    <div
      className="fit-frame relative flex items-center justify-center overflow-hidden rounded-sm border border-line bg-surface"
      style={fitStyle(ratio)}
    >
      {backdrop}
      <div
        aria-hidden
        className="anim-develop absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse at 50% 40%, var(--raised), transparent 70%)",
        }}
      />
      <div className="relative rounded-lg bg-veil px-4 py-3 text-center">
        <p className="tnum font-mono text-3xl font-medium">
          {percent != null ? `${percent}%` : formatElapsed(elapsedMs)}
        </p>
        <p className="mt-1 text-sm">{phaseLabel(run, view)}</p>
        <p className="tnum mt-0.5 text-xs text-ink-2">
          {[percent != null ? `trwa ${formatElapsed(elapsedMs)}` : null, remaining]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <div className="absolute inset-x-0 bottom-0 h-1 bg-line" aria-hidden>
        {percent != null ? (
          <div
            className="h-full origin-left bg-action transition-transform duration-500"
            style={{ transform: `scaleX(${percent / 100})` }}
          />
        ) : (
          <div className="anim-slide h-full w-1/4 bg-action" />
        )}
      </div>
    </div>
  );
}

/** Pasek etapu: ciemne to praca potwierdzona, jaśniejsze to szacunek z czasu. */
function StageBar({ stage }: { stage: StageView }) {
  const { status, confirmed, expected } = stage;
  const fill = "absolute inset-0 origin-left rounded-full transition-transform duration-500";
  return (
    <div aria-hidden className="relative mt-1 h-1.5 overflow-hidden rounded-full bg-line">
      {status === "active" && expected === null && confirmed === 0 ? (
        <div className="anim-slide h-full w-1/4 rounded-full bg-action opacity-40" />
      ) : null}
      {expected !== null ? (
        <div className={`${fill} bg-action opacity-40`} style={{ transform: `scaleX(${expected})` }} />
      ) : null}
      <div
        className={`${fill} bg-action ${status === "cached" ? "opacity-25" : ""}`}
        style={{ transform: `scaleX(${confirmed})` }}
      />
    </div>
  );
}

/** Wszystkie etapy: co już było i ile trwało, co trwa, co zostało. */
export function StageList({ view }: { view: TimelineView }) {
  return (
    <ol
      aria-label="Etapy"
      className="mx-3 mb-3 grid gap-x-6 text-sm sm:grid-cols-2 lg:mx-6 lg:mb-4 xl:grid-cols-3"
    >
      {view.stages.map((s) => {
        const active = s.status === "active";
        const typical = s.typicalMs === null ? null : s.typicalMs < 950 ? "<1 s" : `ok. ${formatDuration(s.typicalMs)}`;
        const time =
          s.status === "cached"
            ? "z pamięci"
            : s.status === "done"
              ? s.ms !== null
                ? formatDuration(s.ms)
                : ""
              : active
                ? [s.ms !== null ? formatDuration(s.ms) : null, typical && `z ${typical}`].filter(Boolean).join(" ")
                : (typical ?? "");
        return (
          <li
            key={s.id}
            aria-current={active ? "step" : undefined}
            className={`py-1.5 ${active ? "font-medium" : s.status === "todo" ? "text-ink-2" : ""}`}
          >
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate">
                {s.label}
                {s.stepMax ? <span className="tnum font-mono text-xs"> {s.step}/{s.stepMax}</span> : null}
              </span>
              <span className="tnum shrink-0 font-mono text-xs">{time}</span>
            </div>
            <StageBar stage={s} />
          </li>
        );
      })}
    </ol>
  );
}

export function Stage({
  kind,
  run,
  view,
  elapsedMs,
  item,
  compare,
  onEndCompare,
  onOpen,
  ratio,
  empty,
  runBackdrop,
  custom,
}: {
  kind: "image" | "video";
  /** Pokazywane zadanie w toku (null: pokazujemy wynik). */
  run: Run | null;
  /** Zmierzone etapy tego zadania. */
  view: TimelineView | null;
  elapsedMs: number;
  item: StudioItem | null;
  compare: StudioItem | null;
  onEndCompare: () => void;
  onOpen: (item: StudioItem) => void;
  /** Proporcje ramki dla pustego stanu i postępu (szerokość / wysokość). */
  ratio: number;
  empty: React.ReactNode;
  runBackdrop?: React.ReactNode;
  /** Własna zawartość zamiast wyniku (wideo: obraz startowy z kadrem). */
  custom?: React.ReactNode;
}) {
  const box =
    "relative flex min-h-0 items-center justify-center p-3 lg:flex-1 lg:p-6 lg:[container-type:size]";

  if (run) {
    return (
      <>
        <div className={box}>
          <Developing
            run={run}
            view={view}
            elapsedMs={elapsedMs}
            ratio={ratio}
            backdrop={runBackdrop}
          />
        </div>
        {view ? <StageList view={view} /> : null}
      </>
    );
  }

  if (custom) {
    return <div className={box}>{custom}</div>;
  }

  if (item && compare) {
    return (
      <div className={`${box} h-[54dvh] !p-2 lg:h-auto lg:!p-4`}>
        <div className="grid h-full w-full grid-cols-2 gap-2">
          {[item, compare].map((it, i) => (
            <figure key={it.id} className="flex min-h-0 min-w-0 flex-col">
              <div className="flex min-h-0 flex-1 items-center justify-center">
                <Media
                  item={it}
                  onOpen={() => onOpen(it)}
                  label={i === 0 ? "Wynik A" : "Wynik B"}
                />
              </div>
              <figcaption className="tnum truncate pt-1.5 text-center font-mono text-xs text-ink-2">
                <span className="font-medium text-ink">{i === 0 ? "A" : "B"}</span>
                {it.recipe?.seed != null ? ` · seed ${it.recipe.seed}` : ""}
              </figcaption>
            </figure>
          ))}
        </div>
        <button
          type="button"
          onClick={onEndCompare}
          className="btn absolute right-2 top-2 border-line bg-veil backdrop-blur"
        >
          <IconClose />
          Zakończ porównanie
        </button>
      </div>
    );
  }

  if (item) {
    return (
      <div className={box}>
        <Media
          item={item}
          onOpen={() => onOpen(item)}
          label={kind === "video" ? "Film" : "Obraz"}
        />
      </div>
    );
  }

  return (
    <div className={box}>
      <div
        className="fit-frame flex items-center justify-center rounded-sm border border-line bg-surface"
        style={fitStyle(ratio)}
      >
        {empty}
      </div>
    </div>
  );
}

export type ResultActions = {
  onVariant: (item: StudioItem) => void;
  onRepeat: (item: StudioItem) => void;
  onUse: (item: StudioItem) => void;
  onMakeVideo?: (item: StudioItem) => void;
  onDownload: (item: StudioItem) => void;
  onCompare?: () => void;
  onOpen: (item: StudioItem) => void;
  onLockSeed?: (seed: number) => void;
};

/** Po zakończeniu: ile trwało i co ile zajęło. Pasek to udział w całości. */
function TimingSummary({ timing }: { timing: JobTiming }) {
  const whole = timing.totalMs ?? timing.rows.reduce((a, r) => a + (r.ms ?? 0), 0);
  return (
    <details open className="text-sm">
      <summary className="tnum min-h-8 cursor-pointer py-1 font-medium">
        {timing.totalMs !== null
          ? `Całość: ${formatExact(timing.totalMs)}`
          : "Czasy etapów (początku zadania ta przeglądarka nie widziała)"}
      </summary>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 sm:gap-x-6 xl:grid-cols-4">
        {timing.rows.map((r) => (
          <li key={r.label} className="min-w-0">
            <div className="flex items-baseline gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate" title={r.label}>{r.label}</span>
              <span className="tnum shrink-0 font-mono">
                {r.cached ? "z pamięci" : r.ms === null ? "brak pomiaru" : formatExact(r.ms)}
              </span>
            </div>
            <div aria-hidden className="mt-0.5 h-1 overflow-hidden rounded-full bg-line">
              <div
                className="h-full origin-left rounded-full bg-action"
                style={{ transform: `scaleX(${whole > 0 ? Math.min(1, (r.ms ?? 0) / whole) : 0})` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Metryczka i akcje pod wynikiem: to, czego trzeba do następnej próby. */
export function ResultBar({
  item,
  actions,
  busy,
  comparing,
  canCompare,
  lockedSeed,
}: {
  item: StudioItem;
  actions: ResultActions;
  /** Trwa zadanie: nowych nie uruchamiamy. */
  busy: boolean;
  comparing: boolean;
  canCompare: boolean;
  lockedSeed: number | null;
}) {
  const [showExpanded, setShowExpanded] = useState(false);
  const timing = readTiming(item);
  const recipe = item.recipe;
  const facts = recipeFacts(recipe);
  const styles = styleLabels(recipe);
  const seed = recipe?.seed;
  const noRecipe = "Ten plik nie ma zapisanych ustawień";
  const whenBusy = "Poczekaj, aż skończy się bieżące zadanie";
  const runTitle = !recipe ? noRecipe : busy ? whenBusy : undefined;

  return (
    <div className="space-y-2 px-3 pb-2 lg:px-6">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="tnum min-w-0 font-mono text-xs text-ink-2">
          {facts.length > 0 ? facts.join(" · ") : "Plik bez zapisanych ustawień"}
          {seed != null ? ` · seed ${seed}` : ""}
        </p>
        {seed != null && actions.onLockSeed ? (
          lockedSeed === seed ? (
            <span className="inline-flex items-center gap-1 text-xs text-ink-2">
              <IconLock width={14} height={14} /> seed zablokowany
            </span>
          ) : (
            <button
              type="button"
              onClick={() => actions.onLockSeed!(seed)}
              className="-my-3 inline-flex min-h-11 items-center gap-1 text-xs font-medium underline underline-offset-4"
              title="Następne obrazy powstaną z tym samym seedem"
            >
              <IconLock width={14} height={14} /> Zablokuj seed
            </button>
          )
        ) : null}
      </div>
      {recipe?.prompt ? (
        <p className="line-clamp-2 text-sm" title={recipe.prompt}>
          {recipe.prompt}
          {styles.length > 0 ? <span className="text-ink-2"> · {styles.join(", ")}</span> : null}
        </p>
      ) : null}
      {item.expandedPrompt ? (
        <div>
          <button
            type="button"
            aria-expanded={showExpanded}
            onClick={() => setShowExpanded((v) => !v)}
            className="-my-2 inline-flex min-h-11 items-center text-xs text-ink-2 underline-offset-4 hover:underline"
          >
            {showExpanded ? "Ukryj opis rozwinięty przez model" : "Pokaż opis rozwinięty przez model"}
          </button>
          {showExpanded ? (
            <p className="thin-scroll mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg border border-line bg-surface p-3 font-mono text-xs leading-relaxed">
              {item.expandedPrompt}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap">
        <button
          type="button"
          className="btn px-2.5"
          disabled={!recipe || busy}
          title={runTitle ?? "Te same ustawienia, nowy seed"}
          onClick={() => actions.onVariant(item)}
        >
          <IconDice /> Wariant
        </button>
        <button
          type="button"
          className="btn px-2.5"
          disabled={!recipe || busy}
          title={runTitle ?? "Te same ustawienia i ten sam seed"}
          onClick={() => actions.onRepeat(item)}
        >
          <IconRepeat /> Powtórz
        </button>
        <button
          type="button"
          className="btn px-2.5"
          disabled={!recipe}
          title={recipe ? "Wpisz opis i ustawienia tego wyniku do formularza" : noRecipe}
          onClick={() => actions.onUse(item)}
        >
          <IconUse /> <span className="sm:hidden">Ustawienia</span>
          <span className="hidden sm:inline">Użyj ustawień</span>
        </button>
        {actions.onMakeVideo && item.kind === "image" ? (
          <button type="button" className="btn px-2.5" onClick={() => actions.onMakeVideo!(item)}>
            <IconFilm /> Zrób film
          </button>
        ) : null}
        <button type="button" className="btn px-2.5" onClick={() => actions.onDownload(item)}>
          <IconDownload /> Pobierz
        </button>
        {actions.onCompare ? (
          <button
            type="button"
            className="btn px-2.5"
            aria-pressed={comparing}
            disabled={!canCompare}
            title={canCompare ? "Dwa wyniki obok siebie" : "Do porównania potrzeba dwóch wyników"}
            onClick={actions.onCompare}
          >
            <IconCompare /> Porównaj
          </button>
        ) : null}
        <button
          type="button"
          className="btn px-2.5 max-sm:hidden"
          onClick={() => actions.onOpen(item)}
          title="Cały ekran"
        >
          <IconExpand /> Powiększ
        </button>
      </div>
      {timing && !comparing ? <TimingSummary timing={timing} /> : null}
    </div>
  );
}
