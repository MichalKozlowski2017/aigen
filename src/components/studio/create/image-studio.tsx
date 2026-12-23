"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { DEFAULT_MOSS_NEGATIVE } from "@/lib/studio/defaults";
import {
  IMAGE_ENGINES,
  getImageEngine,
  resolveImageEngine,
  type ImageEngine,
} from "@/lib/studio/image-engines";
import {
  DEFAULT_IMAGE_FORMAT,
  DEFAULT_IMAGE_SIZE_TIER,
  IMAGE_DIMENSION_MAX,
  IMAGE_DIMENSION_MIN,
  IMAGE_DIMENSION_STEP,
  IMAGE_FORMAT_PRESETS,
  IMAGE_SIZE_TIERS,
  getImageSize,
  isAcceptedImageDimension,
  type ImageFormatId,
  type ImageSizeTier,
} from "@/lib/studio/image-presets";
import {
  PROMPT_STYLES,
  togglePromptStyle,
  type PromptStyleId,
} from "@/lib/studio/prompt-styles";
import type { Recipe } from "@/lib/studio/types";
import { readJson, useIsDesktop, writeJson } from "../ui/client";
import { Disclosure, NumberInput, Segmented } from "../ui/controls";
import { IconDice, IconSliders } from "../ui/icons";
import { Filmstrip } from "./filmstrip";
import { clearHandoff, peekHandoff, sendHandoff } from "./handoff";
import { downloadMedia, itemUrl, type StudioItem } from "./media";
import { ModelPromptPreview, PromptField } from "./prompt-field";
import { RunBar } from "./run-bar";
import { ResultBar, Stage } from "./stage";
import { StudioFrame } from "./studio-frame";
import { submitErrorFrom, useJobRunner, type Finished } from "./use-job-runner";
import { usePromptPreview } from "./use-prompt-preview";
import { useRecent } from "./use-recent";
import { Viewer } from "./viewer";

const FORM_KEY = "aigen.form.image";

type ImageForm = {
  prompt: string;
  styles: PromptStyleId[];
  format: ImageFormatId;
  tier: ImageSizeTier;
  custom: boolean;
  width: string;
  height: string;
  model: ImageEngine;
  seedLocked: boolean;
  seed: string;
  batch: number;
  negative: string;
  upsample: boolean;
};

/** Jedno zdanie o modelu, przy decyzji. */
const MODEL_NOTES: Record<ImageEngine, string> = {
  flux3: "Najszybszy: kilkanaście sekund na obraz.",
  moss: "Około 15 s. Lepiej trzyma napisy i układ sceny, ma pole „czego ma nie być”.",
  flux2: "Najwolniejszy, około minuty. Tylko do użytku niekomercyjnego.",
};

function defaultForm(model: ImageEngine): ImageForm {
  const size = getImageSize(DEFAULT_IMAGE_FORMAT, DEFAULT_IMAGE_SIZE_TIER);
  return {
    prompt: "",
    styles: [],
    format: DEFAULT_IMAGE_FORMAT,
    tier: DEFAULT_IMAGE_SIZE_TIER,
    custom: false,
    width: String(size.width),
    height: String(size.height),
    model,
    seedLocked: false,
    seed: "",
    batch: 1,
    negative: "",
    upsample: true,
  };
}

function loadForm(model: ImageEngine): ImageForm {
  const base = defaultForm(model);
  const stored = readJson<Partial<ImageForm>>(FORM_KEY);
  if (!stored || typeof stored !== "object") return base;
  const styleIds = PROMPT_STYLES.map((s) => s.id);
  return {
    ...base,
    prompt: typeof stored.prompt === "string" ? stored.prompt : base.prompt,
    styles: Array.isArray(stored.styles)
      ? stored.styles.filter((s) => styleIds.includes(s))
      : base.styles,
    format: IMAGE_FORMAT_PRESETS.some((p) => p.id === stored.format) ? stored.format! : base.format,
    tier: IMAGE_SIZE_TIERS.some((t) => t.id === stored.tier) ? stored.tier! : base.tier,
    custom: Boolean(stored.custom),
    width: typeof stored.width === "string" ? stored.width : base.width,
    height: typeof stored.height === "string" ? stored.height : base.height,
    model: IMAGE_ENGINES.some((e) => e.id === stored.model) ? stored.model! : base.model,
    seedLocked: Boolean(stored.seedLocked) && Boolean(stored.seed),
    seed: typeof stored.seed === "string" ? stored.seed : "",
    batch: [1, 2, 3, 4].includes(Number(stored.batch)) ? Number(stored.batch) : 1,
    negative: typeof stored.negative === "string" ? stored.negative : "",
    upsample: stored.upsample !== false,
  };
}

/** Ustawienia zapisane przy wyniku → formularz. */
function formFromRecipe(recipe: Recipe, base: ImageForm, lockSeed: boolean): ImageForm {
  let format = base.format;
  let tier = base.tier;
  let custom = false;
  const { width, height } = recipe;
  if (width && height) {
    custom = true;
    for (const preset of IMAGE_FORMAT_PRESETS) {
      for (const t of IMAGE_SIZE_TIERS) {
        const size = preset.sizes[t.id];
        if (size.width === width && size.height === height) {
          format = preset.id;
          tier = t.id;
          custom = false;
        }
      }
    }
  }
  const size = getImageSize(format, tier);
  return {
    ...base,
    prompt: recipe.prompt,
    styles: recipe.styles ?? [],
    format,
    tier,
    custom,
    width: String(custom ? width : size.width),
    height: String(custom ? height : size.height),
    model: resolveImageEngine(recipe.engine),
    seedLocked: lockSeed && recipe.seed != null,
    seed: recipe.seed != null ? String(recipe.seed) : "",
    batch: recipe.batch && recipe.batch >= 1 && recipe.batch <= 4 ? recipe.batch : 1,
    negative: recipe.negativePrompt ?? "",
    upsample: recipe.upsample ?? base.upsample,
  };
}

function sizeOf(form: ImageForm): { width: number; height: number } {
  if (form.custom) return { width: Number(form.width), height: Number(form.height) };
  return getImageSize(form.format, form.tier);
}

function dimensionError(value: string): string | null {
  const n = Number(value);
  if (value !== "" && isAcceptedImageDimension(n)) return null;
  const hint =
    value !== "" && Number.isFinite(n)
      ? ` Najbliżej: ${Math.min(
          IMAGE_DIMENSION_MAX,
          Math.max(IMAGE_DIMENSION_MIN, Math.round(n / IMAGE_DIMENSION_STEP) * IMAGE_DIMENSION_STEP)
        )}.`
      : "";
  return `Podaj liczbę od ${IMAGE_DIMENSION_MIN} do ${IMAGE_DIMENSION_MAX}, podzielną przez ${IMAGE_DIMENSION_STEP}.${hint}`;
}

function RatioIcon({ ratio }: { ratio: string }) {
  const [w, h] = ratio.split(":").map(Number) as [number, number];
  const r = w / h;
  const width = r >= 1 ? 20 : 20 * r;
  const height = r >= 1 ? 20 / r : 20;
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect
        x={(24 - width) / 2}
        y={(24 - height) / 2}
        width={width}
        height={height}
        rx="2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}

export function ImageStudio({
  defaultModel,
}: {
  defaultModel: string;
}) {
  const router = useRouter();
  const isDesktop = useIsDesktop();
  const uid = useId();
  const promptRef = useRef<HTMLTextAreaElement | null>(null);

  // Przekazanie z galerii albo z innej strony: ustawienia do wczytania lub od razu do uruchomienia.
  const [boot] = useState(() => peekHandoff("recipe", "image"));
  const [form, setForm] = useState<ImageForm>(() => {
    const stored = loadForm(resolveImageEngine(defaultModel));
    return boot ? formFromRecipe(boot.recipe, stored, boot.mode === "fill") : stored;
  });
  const patch = useCallback((p: Partial<ImageForm>) => setForm((f) => ({ ...f, ...p })), []);

  useEffect(() => {
    writeJson(FORM_KEY, form);
  }, [form]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compareId, setCompareId] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const [watchRun, setWatchRun] = useState(true);
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(
    () => form.custom || form.seedLocked || form.batch > 1
  );
  const [styleHint, setStyleHint] = useState<PromptStyleId | null>(null);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [sizeTouched, setSizeTouched] = useState(false);

  const recent = useRecent("image");
  const { addFront, refresh } = recent;

  const onFinished = useCallback(
    (finished: Finished) => {
      addFront(finished.items);
      setSelectedId(finished.items[0]!.id);
      setWatchRun(false);
      void refresh();
    },
    [addFront, refresh]
  );

  const runner = useJobRunner({ kind: "image", onFinished });
  const { run, start, adopt, setNote, setError: setRunError } = runner;
  const busy = run !== null;

  const spec = getImageEngine(form.model);
  const size = sizeOf(form);
  const widthError = form.custom ? dimensionError(form.width) : null;
  const heightError = form.custom ? dimensionError(form.height) : null;
  const sizeValid = !widthError && !heightError;
  const upsampleActive = form.upsample && spec.supportsUpsample;

  const preview = usePromptPreview({
    prompt: form.prompt,
    negativePrompt: spec.supportsNegative ? form.negative : "",
    kind: "image",
    engine: form.model,
    upsample: form.upsample,
    styles: form.styles,
  });

  const generate = useCallback(
    (f: ImageForm, seedOverride?: number) => {
      const engine = getImageEngine(f.model);
      if (!f.prompt.trim()) {
        setPromptError("Najpierw opisz obraz.");
        promptRef.current?.focus();
        return;
      }
      if (f.custom && (dimensionError(f.width) || dimensionError(f.height))) {
        setSizeTouched(true);
        setAdvancedOpen(true);
        setSheetOpen(true);
        return;
      }
      setPromptError(null);
      const { width, height } = sizeOf(f);
      const seed =
        seedOverride ?? (f.seedLocked && f.seed !== "" ? Math.min(Number(f.seed), 2_147_483_647) : -1);
      const draft: Recipe = {
        aigenRecipe: 1,
        kind: "image",
        engine: f.model,
        prompt: f.prompt,
        negativePrompt: engine.supportsNegative ? f.negative || undefined : undefined,
        width,
        height,
        seed: seed >= 0 ? seed : undefined,
        batch: f.batch,
        upsample: f.upsample,
        styles: f.styles,
      };
      setWatchRun(true);
      setComparing(false);
      void start(draft, async (clientId) => {
        const res = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "image",
            clientId,
            prompt: f.prompt,
            negativePrompt: engine.supportsNegative ? f.negative : "",
            model: f.model,
            width,
            height,
            seed,
            batch: f.batch,
            upsample: f.upsample,
            styles: f.styles,
          }),
        });
        const data = await res.json();
        if (!data.ok) throw submitErrorFrom(data, res.status);
        return {
          promptId: data.promptId as string,
          nodesTotal: typeof data.nodesTotal === "number" ? data.nodesTotal : null,
          recipe: { ...draft, seed: typeof data.seed === "number" ? data.seed : draft.seed },
        };
      });
    },
    [start]
  );

  // Start po przekazaniu z galerii („Wariant”, „Powtórz”).
  useEffect(() => {
    if (!boot) return;
    const timer = window.setTimeout(() => {
      if (!peekHandoff("recipe", "image")) return;
      clearHandoff();
      if (boot.mode === "fill") return;
      const same = boot.mode === "same";
      const next = formFromRecipe(boot.recipe, loadForm(resolveImageEngine(defaultModel)), false);
      generate(next, same ? (boot.recipe.seed ?? -1) : -1);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [boot, defaultModel, generate]);

  // Powrót w trakcie: podejmij obraz, który laptop jeszcze liczy.
  const resumed = useRef(false);
  useEffect(() => {
    if (!recent.loaded || resumed.current) return;
    resumed.current = true;
    const job = recent.active.find((j) => j.recipe?.kind === "image");
    if (job && (job.status === "queued" || job.status === "running")) {
      adopt({ promptId: job.promptId, status: job.status, recipe: job.recipe });
    }
  }, [recent.loaded, recent.active, adopt]);

  const items = recent.items;
  const current = items.find((i) => i.id === selectedId) ?? items[0] ?? null;
  const compareItem =
    comparing && current
      ? (items.find((i) => i.id === compareId && i.id !== current.id) ??
        items[items.indexOf(current) + 1] ??
        items.find((i) => i.id !== current.id) ??
        null)
      : null;
  const showRun = run && watchRun ? run : null;
  const viewerIndex = viewerId ? items.findIndex((i) => i.id === viewerId) : -1;
  const lockedSeed = form.seedLocked && form.seed !== "" ? Number(form.seed) : null;

  const runFromRecipe = useCallback(
    (recipe: Recipe, sameSeed: boolean) => {
      // Seed idzie tylko do tego jednego zadania; formularz zostaje na „za każdym razem inny”.
      const next = formFromRecipe(recipe, form, false);
      setForm(next);
      setViewerId(null);
      generate(next, sameSeed ? (recipe.seed ?? -1) : -1);
    },
    [form, generate]
  );

  const fillFromRecipe = useCallback(
    (recipe: Recipe) => {
      setForm((f) => formFromRecipe(recipe, f, true));
      setViewerId(null);
      setPromptError(null);
      setNote(
        recipe.seed != null
          ? "Wczytano opis i ustawienia. Seed jest zablokowany: zmień opis, a kadr zostanie podobny."
          : "Wczytano opis i ustawienia."
      );
      window.setTimeout(() => promptRef.current?.focus(), 50);
    },
    [setNote]
  );

  const makeVideo = useCallback(
    (item: StudioItem) => {
      sendHandoff({ t: "start", ref: item.ref, url: itemUrl(item) });
      router.push("/video");
    },
    [router]
  );

  const download = useCallback(
    (item: StudioItem) => {
      downloadMedia(itemUrl(item), item.ref.filename).catch((err: Error) =>
        setRunError({ message: err.message })
      );
    },
    [setRunError]
  );

  const tierInfo = IMAGE_SIZE_TIERS.find((t) => t.id === form.tier)!;
  const formatInfo = IMAGE_FORMAT_PRESETS.find((p) => p.id === form.format)!;
  const hintStyle = PROMPT_STYLES.find((s) => s.id === styleHint);

  const advancedSummary = [
    form.seedLocked && form.seed ? `seed ${form.seed}` : null,
    form.custom ? `${form.width || "?"} × ${form.height || "?"}` : null,
    form.batch > 1 ? `${form.batch} obrazy` : null,
    spec.supportsUpsample && !form.upsample ? "opis dosłownie" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const settings = (
    <>
      <fieldset>
        <legend className="label mb-1.5">Styl</legend>
        <div className="flex flex-wrap gap-1.5">
          {PROMPT_STYLES.map((style) => (
            <button
              key={style.id}
              type="button"
              aria-pressed={form.styles.includes(style.id)}
              aria-describedby={styleHint === style.id ? `${uid}-style` : undefined}
              title={style.blurb}
              onClick={() => {
                patch({ styles: togglePromptStyle(form.styles, style.id) });
                setStyleHint(style.id);
              }}
              onMouseEnter={() => setStyleHint(style.id)}
              onFocus={() => setStyleHint(style.id)}
              className="chip"
            >
              {style.label}
            </button>
          ))}
        </div>
        <p id={`${uid}-style`} className="mt-1.5 min-h-10 text-xs text-ink-2">
          {hintStyle
            ? `${hintStyle.label}: ${hintStyle.blurb}.`
            : "Można łączyć. Style, które sobie przeczą, wyłączają się nawzajem."}
        </p>
      </fieldset>

      <div>
        <p className="label mb-1.5">Proporcje</p>
        <Segmented
          label="Proporcje"
          value={form.custom ? null : form.format}
          onChange={(format) => {
            const s = getImageSize(format, form.tier);
            patch({ format, custom: false, width: String(s.width), height: String(s.height) });
          }}
          options={IMAGE_FORMAT_PRESETS.map((p) => ({
            id: p.id,
            name: `${p.label} ${p.ratio}`,
            title: p.label,
            label: (
              <span className="flex flex-col items-center gap-0.5 py-1">
                <RatioIcon ratio={p.ratio} />
                <span className="tnum text-xs">{p.ratio}</span>
              </span>
            ),
          }))}
        />
      </div>

      <div>
        <p className="label mb-1.5">Wielkość</p>
        <Segmented
          label="Wielkość"
          value={form.custom ? null : form.tier}
          onChange={(tier) => {
            const s = getImageSize(form.format, tier);
            patch({ tier, custom: false, width: String(s.width), height: String(s.height) });
          }}
          options={IMAGE_SIZE_TIERS.map((t) => ({ id: t.id, label: t.label }))}
        />
        <p className="tnum mt-1.5 text-xs text-ink-2">
          {form.custom ? (
            <>Własny rozmiar: {form.width || "?"} × {form.height || "?"} px</>
          ) : (
            <>
              {formatInfo.label} {size.width} × {size.height} px · {tierInfo.blurb}
            </>
          )}
        </p>
      </div>

      <div>
        <label htmlFor={`${uid}-model`} className="label mb-1.5">
          Model
        </label>
        <select
          id={`${uid}-model`}
          value={form.model}
          onChange={(e) => patch({ model: e.target.value as ImageEngine })}
          className="field min-h-11"
        >
          {IMAGE_ENGINES.map((engine) => (
            <option key={engine.id} value={engine.id}>
              {engine.label}
            </option>
          ))}
        </select>
        <p className="mt-1.5 text-xs text-ink-2">{MODEL_NOTES[form.model]}</p>
      </div>

      <Disclosure
        title="Zaawansowane"
        summary={advancedSummary}
        open={advancedOpen}
        onToggle={setAdvancedOpen}
      >
        <div>
          <p className="label mb-1.5">Losowość (seed)</p>
          <Segmented
            label="Losowość"
            value={form.seedLocked ? "fixed" : "random"}
            onChange={(mode) =>
              patch({
                seedLocked: mode === "fixed",
                seed:
                  mode === "fixed" && form.seed === ""
                    ? String(current?.recipe?.seed ?? Math.floor(Math.random() * 2_147_483_647))
                    : form.seed,
              })
            }
            options={[
              { id: "random", label: "Za każdym razem inny" },
              { id: "fixed", label: "Stały" },
            ]}
          />
          {form.seedLocked ? (
            <div className="mt-1.5 flex gap-1.5">
              <NumberInput
                value={form.seed}
                onChange={(seed) => patch({ seed })}
                aria-label="Seed"
                placeholder="np. 12345"
              />
              <button
                type="button"
                className="btn btn-icon shrink-0"
                aria-label="Wylosuj nowy seed"
                title="Wylosuj nowy seed"
                onClick={() => patch({ seed: String(Math.floor(Math.random() * 2_147_483_647)) })}
              >
                <IconDice />
              </button>
            </div>
          ) : null}
          <p className="mt-1.5 text-xs text-ink-2">
            {form.seedLocked
              ? "Ten sam seed i opis dają ten sam obraz. Zmieniaj opis, żeby poprawiać jeden kadr."
              : "Każdy obraz wyjdzie inny. Seed wyniku zobaczysz pod podglądem."}
          </p>
        </div>

        <div>
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={form.custom}
              onChange={(e) => {
                setSizeTouched(false);
                patch({
                  custom: e.target.checked,
                  width: String(size.width || form.width),
                  height: String(size.height || form.height),
                });
              }}
            />
            Własny rozmiar
          </label>
          {form.custom ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor={`${uid}-w`} className="label mb-1">
                    Szerokość (px)
                  </label>
                  <NumberInput
                    id={`${uid}-w`}
                    value={form.width}
                    onChange={(width) => patch({ width })}
                    onBlur={() => setSizeTouched(true)}
                    invalid={sizeTouched && Boolean(widthError)}
                    describedBy={`${uid}-size`}
                  />
                </div>
                <div>
                  <label htmlFor={`${uid}-h`} className="label mb-1">
                    Wysokość (px)
                  </label>
                  <NumberInput
                    id={`${uid}-h`}
                    value={form.height}
                    onChange={(height) => patch({ height })}
                    onBlur={() => setSizeTouched(true)}
                    invalid={sizeTouched && Boolean(heightError)}
                    describedBy={`${uid}-size`}
                  />
                </div>
              </div>
              <p
                id={`${uid}-size`}
                className={`mt-1.5 text-xs ${sizeTouched && !sizeValid ? "text-danger" : "text-ink-2"}`}
                role={sizeTouched && !sizeValid ? "alert" : undefined}
              >
                {sizeTouched && !sizeValid
                  ? `${widthError ? "Szerokość" : "Wysokość"}: ${(widthError ?? heightError)!.replace(/^Podaj/, "podaj")}`
                  : `Od ${IMAGE_DIMENSION_MIN} do ${IMAGE_DIMENSION_MAX} px, co ${IMAGE_DIMENSION_STEP} (np. 1024, 1088, 1152).`}
              </p>
            </>
          ) : null}
        </div>

        <div>
          <p className="label mb-1.5">Liczba obrazów naraz</p>
          <Segmented
            label="Liczba obrazów naraz"
            value={form.batch}
            onChange={(batch) => patch({ batch })}
            options={[1, 2, 3, 4].map((n) => ({ id: n, label: String(n) }))}
            className="max-w-60"
          />
        </div>

        {spec.supportsUpsample ? (
          <label className="flex cursor-pointer items-start gap-2.5 py-1 text-sm">
            <input
              type="checkbox"
              checked={form.upsample}
              onChange={(e) => patch({ upsample: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              Pozwól modelowi rozwinąć opis
              <span className="mt-0.5 block text-xs text-ink-2">
                Z krótkiego opisu robi szczegółowy (2–3 s dłużej). Wyłącz, gdy ma być dosłownie.
              </span>
            </span>
          </label>
        ) : null}

        {spec.supportsNegative ? (
          <div>
            <label htmlFor={`${uid}-neg`} className="label mb-1.5">
              Czego ma nie być
            </label>
            <textarea
              id={`${uid}-neg`}
              value={form.negative}
              onChange={(e) => patch({ negative: e.target.value })}
              rows={2}
              maxLength={4000}
              placeholder={DEFAULT_MOSS_NEGATIVE}
              className="field block resize-y"
            />
          </div>
        ) : null}
      </Disclosure>
    </>
  );

  const promptWarnings =
    preview.warnings.length > 0 ? (
      <p className="mt-1.5 text-xs text-warn" role="status">
        {preview.warnings.join(" ")}
      </p>
    ) : null;

  const promptField = (
    <PromptField
      value={form.prompt}
      onChange={(prompt) => {
        patch({ prompt });
        if (promptError) setPromptError(null);
      }}
      onSubmit={() => generate(form)}
      label="Opis obrazu"
      placeholder="Opisz obraz po polsku…"
      compact={!isDesktop}
      error={promptError}
      inputRef={promptRef}
    >
      {promptWarnings}
      {isDesktop ? (
        <ModelPromptPreview
          text={preview.text}
          negative={spec.supportsNegative ? preview.negative : ""}
          busy={preview.busy}
          willExpand={upsampleActive}
        />
      ) : null}
    </PromptField>
  );

  const styleCount = form.styles.length;
  const summary = [
    form.custom ? `${form.width}×${form.height}` : `${formatInfo.ratio} · ${tierInfo.label}`,
    styleCount === 1
      ? PROMPT_STYLES.find((s) => s.id === form.styles[0])!.label
      : styleCount > 1
        ? `${styleCount} style`
        : null,
    form.seedLocked && form.seed ? "stały seed" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const stage = (
    <>
      <Stage
        kind="image"
        run={showRun}
        view={runner.view}
        elapsedMs={runner.elapsedMs}
        item={current}
        compare={compareItem}
        onEndCompare={() => setComparing(false)}
        onOpen={(item) => setViewerId(item.id)}
        ratio={
          showRun?.recipe?.width && showRun.recipe.height
            ? showRun.recipe.width / showRun.recipe.height
            : sizeValid && size.width > 0
              ? size.width / size.height
              : 1
        }
        empty={
          <p className="max-w-xs px-6 text-center text-sm text-ink-2">
            {recent.loaded
              ? "Tu pojawi się obraz. Opisz go i kliknij Generuj."
              : "Wczytuję ostatnie wyniki…"}
          </p>
        }
      />
      {current && !showRun ? (
        <ResultBar
          item={current}
          busy={busy}
          comparing={comparing}
          canCompare={items.length > 1}
          lockedSeed={lockedSeed}
          actions={{
            onVariant: (item) => item.recipe && runFromRecipe(item.recipe, false),
            onRepeat: (item) => item.recipe && runFromRecipe(item.recipe, true),
            onUse: (item) => item.recipe && fillFromRecipe(item.recipe),
            onMakeVideo: makeVideo,
            onDownload: download,
            onCompare: () => {
              setComparing((v) => !v);
              setCompareId(null);
            },
            onOpen: (item) => setViewerId(item.id),
            onLockSeed: (seed) => {
              patch({ seedLocked: true, seed: String(seed) });
              setAdvancedOpen(true);
            },
          }}
        />
      ) : null}
      <Filmstrip
        items={items}
        selectedId={current?.id ?? null}
        compareId={compareItem?.id ?? null}
        comparing={comparing && !showRun}
        pending={busy}
        pendingActive={Boolean(showRun)}
        onPending={() => setWatchRun(true)}
        onSelect={(item) => {
          if (comparing && !showRun && current && item.id !== current.id) {
            setCompareId(item.id);
          } else {
            setSelectedId(item.id);
            setWatchRun(false);
          }
        }}
      />
    </>
  );

  return (
    <>
      <StudioFrame
        isDesktop={isDesktop}
        title="Nowy obraz"
        panel={
          <>
            {promptField}
            {settings}
          </>
        }
        runBar={
          <RunBar
            runner={runner}
            kind="image"
            label={form.batch > 1 ? `Generuj ${form.batch} obrazy` : "Generuj"}
            onGenerate={() => generate(form)}
            showShortcut
            leading={
              isDesktop || busy ? null : (
                <button
                  type="button"
                  onClick={() => setSheetOpen(true)}
                  className="btn min-h-12 min-w-0 shrink justify-start px-3"
                  aria-label={`Ustawienia: ${summary}`}
                >
                  <IconSliders className="shrink-0" />
                  <span className="truncate text-xs">{summary}</span>
                </button>
              )
            }
          />
        }
        stage={stage}
        mobileDock={promptField}
        sheet={
          <>
            {settings}
            <ModelPromptPreview
              text={preview.text}
              negative={spec.supportsNegative ? preview.negative : ""}
              busy={preview.busy}
              willExpand={upsampleActive}
            />
          </>
        }
        sheetTitle="Ustawienia obrazu"
        sheetOpen={sheetOpen && !isDesktop}
        onSheetClose={() => setSheetOpen(false)}
      />
      <Viewer
        items={items}
        index={viewerIndex >= 0 ? viewerIndex : null}
        onIndex={(i) => setViewerId(items[i]?.id ?? null)}
        onClose={() => setViewerId(null)}
        busy={busy}
        actions={{
          onVariant: (_item, recipe) => runFromRecipe(recipe, false),
          onRepeat: (_item, recipe) => runFromRecipe(recipe, true),
          onUse: (_item, recipe) => fillFromRecipe(recipe),
          onMakeVideo: makeVideo,
          onDownload: download,
        }}
      />
    </>
  );
}
