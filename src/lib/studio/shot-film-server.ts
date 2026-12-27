import { randomUUID } from "node:crypto";
import { emptyProgress, enqueuePrompt } from "./comfy-client";
import { formatPolishPhase } from "./comfy-progress";
import { ensureStartImageInComfyInput } from "./ensure-start-image";
import { loadMachineStats } from "./machine";
import { preparePromptForModel } from "./prompt-boost";
import { buildRecipe } from "./recipe";
import { generateBodySchema, type FilmBody, type ShotsBody } from "./schemas";
import { planMusic, shotPrompt } from "./shot-film";
import type { ShotFilmRecipe } from "./types";
import { persist, shotFilmFilename, type VideoPipelineState } from "./video-pipeline";
import { buildMusicWorkflow, buildWorkflow, planVideo, resolveSeed, videoSizeForOrientation } from "./workflow-builder";

/**
 * ACE-Step wycisza utwór kilkanaście sekund przed zamówionym końcem (8 z 8 prób), więc bez
 * zapasu finał filmu zostawał bez muzyki. Worker ucina nadmiar i sam wycisza końcówkę.
 */
const MUSIC_SPARE_SEC = 15;
/** Do tylu ujęć i jednego utworu wystarcza worker sprzed długich filmów. */
const SHORT_FILM_SHOTS = 10;
/** Pełne opisy są w `film.shots`; to tylko podpis w galerii. */
const RECIPE_PROMPT_MAX = 4000;

export type SentTake = { shot: number; promptId: string; seed: number };

const toEnglish = async (prompt: string) =>
  prompt.trim()
    ? preparePromptForModel({ prompt, kind: "video", engine: "ltx", upsample: false })
    : { modelPrompt: "", warnings: [] as string[] };

/**
 * Zleca wszystkie ujęcia naraz: kolejka ComfyUI liczy je dalej po zamknięciu strony.
 * Najpierw po jednej wersji każdego, żeby cały film dało się obejrzeć jak najwcześniej.
 */
export async function enqueueShots(
  body: ShotsBody
): Promise<{ takes: SentTake[]; warnings: string[]; error: unknown }> {
  // Ujęcia jednej sceny mają wspólny opis miejsca: tłumaczymy go raz.
  const places = [...new Set(body.shots.map((s) => s.scene))];
  const [look, ...rest] = await Promise.all([body.look, ...places, ...body.shots.map((s) => s.text)].map(toEnglish));
  const texts = rest.slice(places.length);
  const starts = await Promise.all(
    body.shots.map((s) =>
      s.startImage?.trim()
        ? ensureStartImageInComfyInput(s.startImage.trim(), s.startImageSource ?? null).then((e) => e.startImage)
        : undefined
    )
  );
  const size = videoSizeForOrientation("ltx", body.orientation);
  const takes: SentTake[] = [];
  let error: unknown = null;
  try {
    for (let version = 0; version < body.versions; version += 1) {
      for (const [shot, spec] of body.shots.entries()) {
        const seed = resolveSeed(-1);
        // Dosłownie: rozwijanie opisu dopisywałoby każdemu ujęciu inne szczegóły tej samej postaci.
        // Gotowy opis wstawiamy po sprawdzeniu: z wyglądem, miejscem i postaciami bywa dłuższy niż PROMPT_MAX.
        const checked = generateBodySchema.parse({
          kind: "video",
          videoEngine: "ltx",
          prompt: "shot",
          durationSec: spec.durationSec,
          orientation: body.orientation,
          ...size,
          seed,
          upsample: false,
          startImage: starts[shot],
        });
        const parsed = {
          ...checked,
          prompt: shotPrompt(look!.modelPrompt, texts[shot]!.modelPrompt, rest[places.indexOf(spec.scene)]!.modelPrompt),
        };
        const { workflow } = await buildWorkflow(parsed);
        const sent = await enqueuePrompt(workflow, body.clientId, buildRecipe(parsed, "ltx"));
        takes.push({ shot, promptId: sent.promptId, seed });
      }
    }
  } catch (err) {
    error = err;
  }
  return { takes, warnings: [...new Set([look!, ...rest].flatMap((b) => b.warnings))], error };
}

/** Zleca muzykę i zapisuje plan filmu; resztę robi worker na Legionie (advance_film). */
export async function startShotFilm(body: FilmBody): Promise<VideoPipelineState> {
  const worker = await loadMachineStats().catch(() => null);
  if (!worker) {
    throw new Error("Worker na laptopie nie działa, a to on skleja film. Uruchom go i spróbuj jeszcze raz.");
  }
  const parts = body.music
    ? planMusic(body.clips.map((c, i) => ({ durationSec: c.durationSec, scene: body.film.shots[i]?.scene })))
    : [];
  if ((worker.film ?? 1) < 2 && (body.clips.length > SHORT_FILM_SHOTS || parts.length > 1)) {
    throw new Error("Worker na laptopie jest w starszej wersji i nie sklei tak długiego filmu. Zaktualizuj go.");
  }
  const seconds = body.clips.reduce((n, c) => n + c.durationSec, 0);
  const size = videoSizeForOrientation("ltx", body.orientation);
  const film: ShotFilmRecipe = {
    ...body.film,
    shots: body.film.shots.map((s, i) => {
      const clip = body.clips[i];
      return clip ? { ...s, take: { filename: clip.filename, subfolder: clip.subfolder, type: clip.type } } : s;
    }),
    music: body.music,
    sound: body.sound,
  };
  const id = randomUUID();
  const state: VideoPipelineState = {
    id,
    durableFilename: shotFilmFilename(id),
    status: "queued",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    engine: "ltx",
    film: { clips: body.clips, sound: body.sound },
    recipe: {
      ...buildRecipe(
        {
          kind: "video",
          prompt: body.film.shots.map((s) => s.text.trim()).join("\n\n").slice(0, RECIPE_PROMPT_MAX),
          ...size,
          durationSec: seconds,
          orientation: body.orientation,
        },
        "ltx"
      ),
      film,
    },
    body: generateBodySchema.parse({ kind: "video", prompt: "film", videoEngine: "ltx", clientId: body.clientId }),
    plan: planVideo({ videoEngine: "ltx" }).chunkPlan!,
    chunkIndex: 0,
    currentPromptId: null,
    // Dopóki zlecamy muzykę, worker ma nie zaczynać sklejania.
    advancingUntil: Date.now() + 120_000,
    clips: [],
    cursorStart: "",
    cursorSource: null,
    outputs: [],
    error: null,
    progress: emptyProgress({ stage: "queued", phase: formatPolishPhase({ stage: "queued" }) }),
  };
  await persist(state);
  if (!state.durableSavedAt) {
    throw new Error("Nie udało się zapisać planu filmu na laptopie. Spróbuj jeszcze raz.");
  }
  try {
    if (body.music) {
      const prompt = (await toEnglish(body.music.prompt)).modelPrompt;
      const tracks: Array<{ promptId: string; at: number; seconds: number }> = [];
      for (const part of parts) {
        const graph = buildMusicWorkflow({
          prompt,
          bpm: body.music.bpm,
          seconds: part.seconds + MUSIC_SPARE_SEC,
          seed: resolveSeed(-1),
        });
        tracks.push({ ...part, promptId: (await enqueuePrompt(graph, body.clientId)).promptId });
      }
      state.currentPromptId = tracks.at(-1)!.promptId;
      if (tracks.length > 1) state.film!.musicParts = tracks;
    }
    state.advancingUntil = undefined;
    await persist(state);
  } catch (err) {
    state.status = "failed";
    state.error = err instanceof Error ? err.message : "Nie udało się zlecić muzyki";
    state.advancingUntil = undefined;
    await persist(state);
    throw err;
  }
  return state;
}
