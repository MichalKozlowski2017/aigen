"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import type { JobProgress } from "@/lib/studio/comfy-client";
import {
  DEFAULT_LTX_NEGATIVE,
  DEFAULT_MOSS_NEGATIVE,
  DEFAULT_WAN_NEGATIVE,
  VIDEO_CAMERA_GUARD,
} from "@/lib/studio/defaults";
import {
  IMAGE_VIDEO_RAM_TIP,
  getImageEngine,
  resolveImageEngine,
  type ImageModelOption,
} from "@/lib/studio/image-engines";
import {
  IMAGE_DIMENSION_MAX,
  IMAGE_DIMENSION_MIN,
  IMAGE_DIMENSION_STEP,
  IMAGE_FORMAT_CUSTOM,
  IMAGE_FORMAT_PRESETS,
  getImageFormatPreset,
  type ImageFormatSelection,
} from "@/lib/studio/image-presets";
import {
  shouldFreeBeforeJob,
  writeLastEngineFamily,
} from "@/lib/studio/last-engine";
import type { GalleryItem } from "@/lib/studio/types";
import {
  DEFAULT_VIDEO_ENGINE,
  LTX_UI_LIMITS,
  MINIMAX_API_KEY_ENV,
  VIDEO_ENGINE_OPTIONS,
  clampLtxDuration,
  clampMinimaxDuration,
  formatUsdPerSec,
  getMinimaxEngine,
  isMinimaxVideoEngine,
  minimaxEstimatedUsd,
  minimaxUiLimits,
  VIDEO_ORIENTATION_LAST_KEY,
  VIDEO_ORIENTATION_OPTIONS,
  VIDEO_ORIENTATION_STORAGE_KEY,
  WAN_CHUNK_LENGTH_OPTIONS,
  WAN_CHUNK_PREFERRED_FAST,
  WAN_CHUNK_QUALITY_720,
  WAN_CHUNK_SMOKE,
  WAN_FPS_OPTIONS,
  WAN_UI_LIMITS,
  applyVideoOrientationSize,
  isChunkedVideoEngine,
  parseVideoOrientationMode,
  parseVideoOrientationResolved,
  planLtxVideo,
  planMinimaxVideo,
  planWanVideo,
  resolveVideoOrientation,
  snapWanFps,
  videoSizeForOrientation,
  type VideoEngineId,
  type VideoOrientationMode,
  type VideoOrientationResolved,
  type WanChunkLengthOption,
} from "@/lib/studio/workflow-builder";
import {
  ImageNormalizeError,
  UPLOAD_MAX_EDGE,
  normalizeImageForUpload,
} from "@/lib/studio/normalize-image-client";
import {
  mergeJobProgressWithWs,
  useComfyWsProgress,
} from "@/components/studio/use-comfy-ws-progress";

/** Czas startu zadania (poza renderem — reguła react-hooks/purity). */
function currentTimeMs(): number {
  return Date.now();
}

async function fileToDataUrl(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const stride = 0x8000;
  for (let i = 0; i < bytes.length; i += stride) {
    binary += String.fromCharCode(...bytes.subarray(i, i + stride));
  }
  const mime = file.type === "image/jpg" ? "image/jpeg" : file.type || "image/jpeg";
  return `data:${mime};base64,${btoa(binary)}`;
}

function readStoredOrientation(): {
  mode: VideoOrientationMode;
  lastExplicit: VideoOrientationResolved | null;
} {
  if (typeof window === "undefined") {
    return { mode: "auto", lastExplicit: null };
  }
  try {
    return {
      mode: parseVideoOrientationMode(
        window.localStorage.getItem(VIDEO_ORIENTATION_STORAGE_KEY)
      ),
      lastExplicit: parseVideoOrientationResolved(
        window.localStorage.getItem(VIDEO_ORIENTATION_LAST_KEY)
      ),
    };
  } catch {
    return { mode: "auto", lastExplicit: null };
  }
}

type JobOutput = {
  filename: string;
  subfolder: string;
  type: string;
  /** Dysk galerii (MiniMax). Bez tego podgląd idzie przez Comfy /view. */
  url?: string;
};

/** Wan 2.2: ~2 min na odcinek; długie wideo + post → długi deadline. */
const JOB_POLL_INTERVAL_MS = 2_000;
const JOB_POLL_MAX_MS = 90 * 60 * 1_000;
const PIPELINE_STORAGE_KEY = "aigen.videoPipeline";

type ErrorDetail = {
  message: string;
  hint?: string;
  linkHref?: string;
  linkLabel?: string;
  code?: string;
  details?: string;
  nodeErrors?: unknown;
  comfyError?: unknown;
};

type StartImageSource = {
  filename: string;
  subfolder?: string;
  type?: string;
};

type Props = {
  defaultModel: string;
  /** Silniki obrazu (FLUX 3, MOSS, Flux.2). */
  imageModels?: ImageModelOption[];
  kind?: "image" | "video";
  videoLimitsNote?: string;
  /** Publiczny COMFYUI_URL — live WS progress (sampling i/N). */
  comfyUrl?: string | null;
  /** Czy serwer ma MINIMAX_API_KEY. Samej wartości nie dostajemy. */
  minimaxConfigured?: boolean;
};

export function GenerateForm({
  defaultModel,
  imageModels,
  kind = "image",
  videoLimitsNote,
  comfyUrl = null,
  minimaxConfigured = false,
}: Props) {
  const [prompt, setPrompt] = useState("");
  const [model, setModel] = useState(defaultModel);
  const imageSpec =
    kind === "image" ? getImageEngine(resolveImageEngine(model)) : null;
  const [negativePrompt, setNegativePrompt] = useState("");
  const [videoEngine, setVideoEngine] = useState<VideoEngineId>(
    DEFAULT_VIDEO_ENGINE
  );
  /** Rozpisywanie promptu w ComfyUI (FLUX 3: Qwen 3.5 9B, LTX-2.5: Gemma 4 E2B). */
  const [upsample, setUpsample] = useState(true);
  /** Wan 2.2: opcjonalny RIFE 16→24 i upscale ×2 po sklejeniu. */
  const [postRife, setPostRife] = useState(false);
  const [postUpscale, setPostUpscale] = useState(false);
  /** Max klatek/odcinek Wan (4n+1). 480p: 81, 720p: 65, test: 33. */
  const [wanChunkMax, setWanChunkMax] = useState<WanChunkLengthOption>(
    WAN_CHUNK_PREFERRED_FAST
  );
  /** Pion / Poziom / Auto — localStorage; Auto z obrazu, inaczej last / poziom. */
  const [orientationMode, setOrientationMode] = useState<VideoOrientationMode>(
    () => (kind === "video" ? readStoredOrientation().mode : "auto")
  );
  const [orientationLast, setOrientationLast] =
    useState<VideoOrientationResolved | null>(() =>
      kind === "video" ? readStoredOrientation().lastExplicit : null
    );
  const [startImageDims, setStartImageDims] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const minimaxEngine = isMinimaxVideoEngine(videoEngine)
    ? getMinimaxEngine(videoEngine)
    : null;
  const videoLimits =
    videoEngine === "wan"
      ? WAN_UI_LIMITS
      : minimaxEngine
        ? minimaxUiLimits(minimaxEngine.id)
        : LTX_UI_LIMITS;
  const [width, setWidth] = useState<number>(() => {
    if (kind !== "video") return getImageFormatPreset("square").width;
    const stored = readStoredOrientation();
    const resolved = resolveVideoOrientation({
      mode: stored.mode,
      lastExplicit: stored.lastExplicit,
    });
    return videoSizeForOrientation(DEFAULT_VIDEO_ENGINE === "wan" ? "wan" : "ltx", resolved).width;
  });
  const [height, setHeight] = useState<number>(() => {
    if (kind !== "video") return getImageFormatPreset("square").height;
    const stored = readStoredOrientation();
    const resolved = resolveVideoOrientation({
      mode: stored.mode,
      lastExplicit: stored.lastExplicit,
    });
    return videoSizeForOrientation(DEFAULT_VIDEO_ENGINE === "wan" ? "wan" : "ltx", resolved).height;
  });
  /** Kwadrat przy 1024×1024. Edycja pól przełącza na Własny. */
  const [imageFormat, setImageFormat] = useState<ImageFormatSelection>("square");
  const [seed, setSeed] = useState(-1);
  const [batch, setBatch] = useState(1);
  const [durationSec, setDurationSec] = useState<number>(
    kind === "video" ? LTX_UI_LIMITS.defaultDurationSec : 5
  );
  const [fps, setFps] = useState<number>(
    kind === "video" ? LTX_UI_LIMITS.defaultFps : 24
  );
  const [startImage, setStartImage] = useState("");
  const [startImageDataUrl, setStartImageDataUrl] = useState<string | null>(
    null
  );
  const startFileRef = useRef<File | null>(null);
  const [startImageSource, setStartImageSource] =
    useState<StartImageSource | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorDetail, setErrorDetail] = useState<ErrorDetail | null>(null);
  const [promptId, setPromptId] = useState<string | null>(null);
  /** Serwerowa orkiestracja odcinków Wan — poll /api/video/pipeline/[id]. */
  const [pipelineId, setPipelineId] = useState<string | null>(() => {
    if (kind !== "video" || typeof window === "undefined") return null;
    try {
      const raw = window.localStorage.getItem(PIPELINE_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as {
        pipelineId?: string;
        savedAt?: number;
      };
      if (!parsed.pipelineId) return null;
      if (parsed.savedAt && Date.now() - parsed.savedAt > JOB_POLL_MAX_MS) {
        window.localStorage.removeItem(PIPELINE_STORAGE_KEY);
        return null;
      }
      return parsed.pipelineId;
    } catch {
      return null;
    }
  });
  const [status, setStatus] = useState<string | null>(() =>
    // Wznów UI po odświeżeniu, gdy localStorage ma aktywny pipeline
    kind === "video" && typeof window !== "undefined"
      ? (() => {
          try {
            const raw = window.localStorage.getItem(PIPELINE_STORAGE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw) as { pipelineId?: string };
            return parsed.pipelineId ? "running" : null;
          } catch {
            return null;
          }
        })()
      : null
  );
  const [outputs, setOutputs] = useState<JobOutput[]>([]);
  const [jobProgress, setJobProgress] = useState<JobProgress | null>(null);
  const [nodesTotalHint, setNodesTotalHint] = useState<number | null>(null);
  const [startedAtMs, setStartedAtMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pending, startTransition] = useTransition();
  const [modelPromptPreview, setModelPromptPreview] = useState("");
  const [modelNegativePreview, setModelNegativePreview] = useState("");
  const [boostWarnings, setBoostWarnings] = useState<string[]>([]);
  const [boostBusy, setBoostBusy] = useState(false);
  const [boostOpen, setBoostOpen] = useState(true);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [galleryItems, setGalleryItems] = useState<GalleryItem[]>([]);
  const [galleryBusy, setGalleryBusy] = useState(false);
  const [galleryError, setGalleryError] = useState<string | null>(null);
  const [pollWarning, setPollWarning] = useState<string | null>(null);
  /** Krótka notka gdy auto /free przy zmianie Obraz↔Wideo. */
  const [engineFreeNote, setEngineFreeNote] = useState<string | null>(null);

  const wsEnabled = Boolean(
    promptId &&
      !promptId.startsWith("minimax:") &&
      status &&
      status !== "completed" &&
      status !== "failed"
  );
  const wsOverlay = useComfyWsProgress(comfyUrl, promptId, wsEnabled);
  const displayProgress = mergeJobProgressWithWs(jobProgress, wsOverlay);

  /** LTX-2.5 i Wan 2.2 mają stałe pary wymiarów pion / poziom. */
  const localVideoEngine: "ltx" | "wan" | null =
    kind === "video" && (videoEngine === "wan" || videoEngine === "ltx")
      ? videoEngine
      : null;

  const resolvedOrientation = localVideoEngine
    ? resolveVideoOrientation({
        mode: orientationMode,
        width: startImageDims?.width ?? width,
        height: startImageDims?.height ?? height,
        lastExplicit: orientationLast,
      })
    : "landscape";

  const orientedSize = localVideoEngine
    ? videoSizeForOrientation(localVideoEngine, resolvedOrientation)
    : null;

  function persistOrientation(
    mode: VideoOrientationMode,
    lastExplicit: VideoOrientationResolved | null
  ) {
    try {
      window.localStorage.setItem(VIDEO_ORIENTATION_STORAGE_KEY, mode);
      if (lastExplicit) {
        window.localStorage.setItem(VIDEO_ORIENTATION_LAST_KEY, lastExplicit);
      }
    } catch {
      /* ignore quota / private mode */
    }
  }

  function applyOrientationMode(mode: VideoOrientationMode) {
    const nextLast: VideoOrientationResolved | null =
      mode === "portrait" || mode === "landscape" ? mode : orientationLast;
    setOrientationMode(mode);
    if (mode === "portrait" || mode === "landscape") {
      setOrientationLast(mode);
    }
    persistOrientation(mode, nextLast);
    if (!localVideoEngine) return;
    const resolved = resolveVideoOrientation({
      mode,
      width: startImageDims?.width,
      height: startImageDims?.height,
      lastExplicit: nextLast,
    });
    const size = videoSizeForOrientation(localVideoEngine, resolved);
    setWidth(size.width);
    setHeight(size.height);
  }

  const videoPlan =
    kind === "video"
      ? videoEngine === "wan"
        ? planWanVideo({
            width: orientedSize?.width ?? width,
            height: orientedSize?.height ?? height,
            fps,
            durationSec,
            maxPerChunk: wanChunkMax,
          })
        : minimaxEngine
          ? planMinimaxVideo({
              videoEngine: minimaxEngine.id,
              durationSec,
            })
          : planLtxVideo({
              width: orientedSize?.width ?? width,
              height: orientedSize?.height ?? height,
              durationSec,
            })
      : null;
  const videoRisky = Boolean(videoPlan?.vramRisky);
  const durationInputMax = videoLimits.maxDurationSec;
  const [chunkInfo, setChunkInfo] = useState<{
    index: number;
    total: number;
    label: string;
  } | null>(null);

  function applyImageFormat(id: ImageFormatSelection) {
    setImageFormat(id);
    if (id === "custom") return;
    const preset = getImageFormatPreset(id);
    setWidth(preset.width);
    setHeight(preset.height);
  }

  function applyVideoEngine(next: VideoEngineId) {
    setVideoEngine(next);
    if (next === "wan" || next === "ltx") {
      const resolved = resolveVideoOrientation({
        mode: orientationMode,
        width: startImageDims?.width,
        height: startImageDims?.height,
        lastExplicit: orientationLast,
      });
      const size = videoSizeForOrientation(next, resolved);
      setWidth(size.width);
      setHeight(size.height);
    }
    if (next === "wan") {
      setFps(WAN_UI_LIMITS.defaultFps);
      setDurationSec(WAN_UI_LIMITS.defaultDurationSec);
      setWanChunkMax(WAN_CHUNK_PREFERRED_FAST);
      setPostRife(false);
      setPostUpscale(false);
    } else if (next === "ltx") {
      setDurationSec(clampLtxDuration(durationSec));
      setFps(LTX_UI_LIMITS.defaultFps);
      setPostRife(false);
      setPostUpscale(false);
    } else if (isMinimaxVideoEngine(next)) {
      const spec = getMinimaxEngine(next);
      setDurationSec(
        clampMinimaxDuration(
          next,
          isMinimaxVideoEngine(videoEngine)
            ? durationSec
            : spec.defaultDurationSec
        )
      );
      setFps(spec.defaultFps);
      setPostRife(false);
      setPostUpscale(false);
      if (startFileRef.current) {
        void uploadStartFile(startFileRef.current, startImageDims, "local");
      }
    }
    if (!isMinimaxVideoEngine(next) && startFileRef.current && !startImageSource) {
      void uploadStartFile(startFileRef.current, startImageDims, "comfy");
    }
  }

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    if (kind !== "video" || !galleryOpen) return;
    let cancelled = false;
    void (async () => {
      setGalleryBusy(true);
      setGalleryError(null);
      try {
        const res = await fetch("/api/gallery?kind=image&limit=40");
        const data = await res.json();
        if (cancelled) return;
        if (!data.ok) {
          setGalleryError(data.error ?? "Nie udało się wczytać galerii");
          setGalleryItems([]);
          return;
        }
        setGalleryItems((data.items as GalleryItem[]) ?? []);
        if ((data.items ?? []).length === 0) {
          setGalleryError(
            data.error ?? "Galeria pusta — najpierw wygeneruj obraz."
          );
        }
      } catch {
        if (!cancelled) setGalleryError("Błąd sieci przy galerii");
      } finally {
        if (!cancelled) setGalleryBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kind, galleryOpen]);

  useEffect(() => {
    const trimmed = prompt.trim();
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      if (!trimmed) {
        if (cancelled) return;
        setModelPromptPreview("");
        setModelNegativePreview("");
        setBoostWarnings([]);
        setBoostBusy(false);
        return;
      }

      if (!cancelled) setBoostBusy(true);
      try {
        const res = await fetch("/api/prompt-boost", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt,
            negativePrompt:
              kind === "video"
                ? negativePrompt.trim() ||
                  (videoEngine === "wan" ? DEFAULT_WAN_NEGATIVE : "")
                : negativePrompt,
            kind,
            engine: kind === "video" ? videoEngine : resolveImageEngine(model),
            upsample,
          }),
        });
        const data = await res.json();
        if (cancelled) return;
        if (!data.ok) {
          setBoostWarnings([data.error ?? "Nie udało się przygotować promptu EN"]);
          setModelPromptPreview(trimmed);
          return;
        }
        setModelPromptPreview(String(data.modelPrompt ?? ""));
        setModelNegativePreview(String(data.modelNegative ?? ""));
        setBoostWarnings(Array.isArray(data.warnings) ? data.warnings : []);
        if (data.translated || data.boosted || data.detectedPolish) {
          setBoostOpen(true);
        }
      } catch {
        if (!cancelled) {
          setBoostWarnings([
            "Podgląd EN niedostępny (sieć) — przy generacji użyję oryginału lub serwerowego boostu.",
          ]);
          setModelPromptPreview(trimmed);
        }
      } finally {
        if (!cancelled) setBoostBusy(false);
      }
    }, trimmed ? 450 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [prompt, negativePrompt, kind, videoEngine, model, upsample]);

  useEffect(() => {
    // Pipeline ma własny poller — nie dubluj /api/jobs.
    if (!promptId || pipelineId) return;
    let cancelled = false;
    let consecutiveErrors = 0;
    const started = Date.now();

    const tick = async () => {
      if (cancelled) return;
      if (Date.now() - started > JOB_POLL_MAX_MS) {
        setError(
          "Timeout odpytywania zadania. Odśwież i sprawdź galerię / Comfy."
        );
        return;
      }
      try {
        const res = await fetch(`/api/jobs/${encodeURIComponent(promptId)}`);
        const data = await res.json();
        if (cancelled) return;
        if (!data.ok) {
          consecutiveErrors += 1;
          setPollWarning(
            data.error ??
              `Błąd statusu (próba ${consecutiveErrors}) — ponawiam…`
          );
          window.setTimeout(tick, Math.min(15_000, JOB_POLL_INTERVAL_MS * consecutiveErrors));
          return;
        }
        consecutiveErrors = 0;
        setPollWarning(null);
        const job = data.job as {
          status: string;
          outputs?: JobOutput[];
          progress?: JobProgress;
        };
        setStatus(job.status);
        setOutputs(job.outputs ?? []);
        if (job.progress) {
          setJobProgress(job.progress);
          if (job.progress.errorMessage && job.status === "failed") {
            setErrorDetail({
              message: job.progress.errorMessage,
              hint: job.progress.errorHint ?? undefined,
              linkHref: job.progress.errorLinkHref ?? undefined,
              linkLabel: job.progress.errorLinkLabel ?? undefined,
            });
            setError(job.progress.errorMessage);
          }
        }
        if (job.status === "completed" || job.status === "failed") {
          return;
        }
        window.setTimeout(tick, JOB_POLL_INTERVAL_MS);
      } catch {
        if (cancelled) return;
        consecutiveErrors += 1;
        // Nie setError + stop — transient (tunel / GPU) nie może zabijać polla.
        setPollWarning(
          `Nie udało się odpytać joba (próba ${consecutiveErrors}) — ponawiam…`
        );
        window.setTimeout(
          tick,
          Math.min(20_000, JOB_POLL_INTERVAL_MS * (1 + consecutiveErrors))
        );
      }
    };
    void tick();
    return () => {
      cancelled = true;
    };
  }, [promptId, pipelineId]);

  useEffect(() => {
    if (!pipelineId) return;
    let cancelled = false;
    let consecutiveErrors = 0;
    const started = Date.now();

    try {
      window.localStorage.setItem(
        PIPELINE_STORAGE_KEY,
        JSON.stringify({ pipelineId, savedAt: Date.now() })
      );
    } catch {
      // ignore
    }

    /** 404 / miss po cold start — nie hard-error na pierwszej odpowiedzi. */
    const PIPELINE_MISS_MAX = 10;
    let consecutiveMisses = 0;

    const tick = async () => {
      if (cancelled) return;
      setStartedAtMs((prev) => prev ?? started);
      if (Date.now() - started > JOB_POLL_MAX_MS) {
        setError(
          "Timeout pipeline wideo. Serwer mógł dokończyć stitch w tle — sprawdź galerię (video-*-stitched)."
        );
        return;
      }
      try {
        const res = await fetch(
          `/api/video/pipeline/${encodeURIComponent(pipelineId)}`
        );
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          recoverable?: boolean;
          code?: string;
          job?: {
            status: string;
            outputs?: JobOutput[];
            progress?: JobProgress;
            promptId?: string;
          };
          chunkInfo?: { index: number; total: number; label: string };
        };
        if (cancelled) return;

        const isMiss =
          res.status === 404 ||
          data.code === "PIPELINE_REHYDRATING" ||
          (typeof data.error === "string" &&
            /nie znaleziony|niedostępny|odzysk/i.test(data.error));

        if (!data.ok) {
          consecutiveErrors += 1;
          if (isMiss) {
            consecutiveMisses += 1;
            if (consecutiveMisses >= PIPELINE_MISS_MAX) {
              const msg =
                "Nie udało się odzyskać pipeline po cold start / redeploy (brak stanu w Comfy). Sprawdź galerię — chunk c0 mógł się dokończyć; ewentualnie uruchom generację ponownie.";
              setError(msg);
              setErrorDetail({
                message: msg,
                hint: "Stan pipeline jest kopiowany do Comfy input (aigen-pipeline-*.json). Jeśli Comfy był offline przy starcie, odzyskanie nie jest możliwe.",
              });
              setPollWarning(null);
              try {
                window.localStorage.removeItem(PIPELINE_STORAGE_KEY);
              } catch {
                // ignore
              }
              return;
            }
            setPollWarning(
              consecutiveMisses === 1
                ? "Odzyskiwanie stanu pipeline z Comfy (cold start / redeploy)…"
                : `Odzyskiwanie pipeline… próba ${consecutiveMisses}/${PIPELINE_MISS_MAX}`
            );
          } else {
            setPollWarning(
              data.error ??
                `Błąd pipeline (próba ${consecutiveErrors}) — ponawiam…`
            );
          }
          window.setTimeout(
            tick,
            Math.min(15_000, JOB_POLL_INTERVAL_MS * Math.max(1, consecutiveMisses || consecutiveErrors))
          );
          return;
        }

        consecutiveErrors = 0;
        consecutiveMisses = 0;
        setPollWarning(null);
        const job = data.job!;
        if (job.promptId) setPromptId(job.promptId);
        setStatus(job.status);
        setOutputs(job.outputs ?? []);
        if (job.progress) setJobProgress(job.progress);
        if (data.chunkInfo) {
          setChunkInfo(data.chunkInfo);
        } else if (job.status === "completed") {
          setChunkInfo(null);
        }
        if (job.status === "failed") {
          const msg =
            job.progress?.errorMessage ?? data.error ?? "Pipeline nieudany";
          setError(msg);
          setErrorDetail({
            message: msg,
            hint: job.progress?.errorHint ?? undefined,
          });
          try {
            window.localStorage.removeItem(PIPELINE_STORAGE_KEY);
          } catch {
            // ignore
          }
          return;
        }
        if (job.status === "completed") {
          try {
            window.localStorage.removeItem(PIPELINE_STORAGE_KEY);
          } catch {
            // ignore
          }
          return;
        }
        window.setTimeout(tick, JOB_POLL_INTERVAL_MS);
      } catch {
        if (cancelled) return;
        consecutiveErrors += 1;
        setPollWarning(
          `Nie udało się odpytać pipeline (próba ${consecutiveErrors}) — serwer i tak dociąga chunki; ponawiam…`
        );
        window.setTimeout(
          tick,
          Math.min(20_000, JOB_POLL_INTERVAL_MS * (1 + consecutiveErrors))
        );
      }
    };
    void tick();
    return () => {
      cancelled = true;
    };
  }, [pipelineId]);

  useEffect(() => {
    if (
      (!promptId && !pipelineId) ||
      status === "completed" ||
      status === "failed"
    ) {
      return;
    }
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [promptId, pipelineId, status]);

  async function uploadStartFile(
    file: File,
    dims?: { width: number; height: number } | null,
    mode: "auto" | "local" | "comfy" = "auto"
  ) {
    const local =
      mode === "local" || (mode === "auto" && minimaxEngine);
    setError(null);
    setErrorDetail(null);
    setUploadBusy(true);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(URL.createObjectURL(file));
    if (local) {
      try {
        const dataUrl = await fileToDataUrl(file);
        if (dataUrl.length > 7_500_000) {
          setError(
            "Obraz jest za duży na żądanie MiniMax. Wybierz mniejsze zdjęcie."
          );
          setStartImage("");
          setStartImageDataUrl(null);
          setStartImageSource(null);
          return;
        }
        setStartImageDataUrl(dataUrl);
        setStartImage(file.name || "start.jpg");
        setStartImageSource(null);
        if (dims && dims.width > 0 && dims.height > 0) {
          setStartImageDims(dims);
        }
      } catch {
        setError("Nie udało się odczytać obrazu startowego.");
        setStartImage("");
        setStartImageDataUrl(null);
        setStartImageSource(null);
      } finally {
        setUploadBusy(false);
      }
      return;
    }
    try {
      const body = new FormData();
      body.append("image", file);
      const res = await fetch("/api/upload", { method: "POST", body });
      const data = await res.json();
      if (!data.ok) {
        setError(data.error ?? "Upload nieudany");
        setStartImage("");
        setStartImageSource(null);
        return;
      }
      // Basename z Comfy /upload/image (input) — ta sama nazwa idzie do LoadImage
      setStartImage(data.startImage as string);
      setStartImageDataUrl(null);
      setStartImageSource({
        filename: (data.name as string) || (data.startImage as string),
        subfolder: "",
        type: "input",
      });
      // Orientacja: Auto z obrazu (po bake EXIF); Pion/Poziom wymuszone
      if (dims && dims.width > 0 && dims.height > 0 && localVideoEngine) {
        setStartImageDims(dims);
        const sized = applyVideoOrientationSize({
          engine: localVideoEngine,
          orientation: orientationMode,
          width: dims.width,
          height: dims.height,
          lastExplicit: orientationLast,
        });
        setWidth(sized.width);
        setHeight(sized.height);
      }
    } catch {
      setError("Błąd sieci przy uploadzie");
      setStartImage("");
      setStartImageSource(null);
    } finally {
      setUploadBusy(false);
    }
  }

  async function onPickFile(file: File | undefined | null) {
    if (!file) return;
    setError(null);
    setErrorDetail(null);
    setUploadBusy(true);
    try {
      // Client: bake EXIF + JPEG + max edge; HEIC try-decode; ProRAW → jasny błąd PL
      const normalized = await normalizeImageForUpload(file);
      startFileRef.current = normalized.file;
      await uploadStartFile(normalized.file, {
        width: normalized.width,
        height: normalized.height,
      });
    } catch (err) {
      setUploadBusy(false);
      if (err instanceof ImageNormalizeError) {
        setError(err.message);
        return;
      }
      setError(
        err instanceof Error
          ? err.message
          : "Wybierz PNG, JPEG, WebP lub GIF (z iPhone’a: zapisz jako JPEG w Photos)"
      );
    }
  }

  async function importGalleryAsStart(item: GalleryItem) {
    setError(null);
    setErrorDetail(null);
    setGalleryError(null);
    setUploadBusy(true);
    try {
      const res = await fetch(item.url);
      if (!res.ok) {
        throw new Error(`Pobieranie z galerii HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const raw = new File([blob], item.name || "gallery-start.png", {
        type: blob.type || item.mime || "image/png",
      });
      const normalized = await normalizeImageForUpload(raw);
      startFileRef.current = normalized.file;
      await uploadStartFile(normalized.file, {
        width: normalized.width,
        height: normalized.height,
      });
      setGalleryOpen(false);
    } catch (err) {
      setUploadBusy(false);
      setError(
        err instanceof ImageNormalizeError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Nie udało się zaimportować obrazu z galerii"
      );
    }
  }

  function applyGenerateError(data: {
    error?: string;
    errorDetail?: ErrorDetail;
    nodeErrors?: unknown;
    comfyError?: unknown;
  }) {
    const detail = data.errorDetail;
    const nodeErrors = data.nodeErrors ?? detail?.nodeErrors;
    setErrorDetail({
      message: detail?.message ?? data.error ?? "Generacja nieudana",
      hint: detail?.hint,
      linkHref: detail?.linkHref,
      linkLabel: detail?.linkLabel,
      code: detail?.code,
      details:
        detail?.details ||
        (nodeErrors
          ? typeof nodeErrors === "string"
            ? nodeErrors
            : JSON.stringify(nodeErrors, null, 2)
          : undefined),
      nodeErrors,
      comfyError: data.comfyError ?? detail?.comfyError,
    });
    setError(data.error ?? detail?.message ?? "Generacja nieudana");
    setStatus(null);
    setStartedAtMs(null);
    setChunkInfo(null);
    setPipelineId(null);
    setPollWarning(null);
  }

  async function maybeFreeOnEngineSwitch(): Promise<void> {
    if (!shouldFreeBeforeJob(kind)) return;
    setEngineFreeNote(
      kind === "image"
        ? "Zwalniam modele wideo przed obrazem…"
        : "Zwalniam modele obrazu przed wideo…"
    );
    try {
      const res = await fetch("/api/comfy/free", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unload_models: true, free_memory: true }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setEngineFreeNote(
          data.error
            ? `Auto-zwolnienie nieudane (${data.error}) — kontynuuję job.`
            : "Auto-zwolnienie nieudane — kontynuuję job."
        );
        return;
      }
      setEngineFreeNote(
        kind === "image"
          ? "Modele wideo zwolnione — startuję obraz."
          : "Modele obrazu zwolnione — startuję wideo."
      );
    } catch {
      setEngineFreeNote("Auto-zwolnienie nieudane (sieć) — kontynuuję job.");
    }
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setErrorDetail(null);
    setPollWarning(null);
    setEngineFreeNote(null);
    setOutputs([]);
    setJobProgress(null);
    setNodesTotalHint(null);
    setStatus("queued");
    setPromptId(null);
    setPipelineId(null);
    setChunkInfo(null);
    setStartedAtMs(currentTimeMs());

    if (
      kind === "video" &&
      !startImage.trim() &&
      !(minimaxEngine && startImageDataUrl)
    ) {
      setError(
        minimaxEngine
          ? "Dodaj obraz startowy — MiniMax jest tylko image-to-video."
          : "Dodaj obraz startowy (upload powyżej) albo wpisz nazwę pliku w Comfy input."
      );
      setStatus(null);
      setStartedAtMs(null);
      return;
    }

    startTransition(async () => {
      try {
        if (!(kind === "video" && minimaxEngine)) {
          await maybeFreeOnEngineSwitch();
        }

        if (kind === "video" && minimaxEngine) {
          const duration = clampMinimaxDuration(minimaxEngine.id, durationSec);
          const res = await fetch("/api/generate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              kind: "video",
              prompt,
              videoEngine: minimaxEngine.id,
              durationSec: duration,
              startImage: startImage.trim() || "start.jpg",
              ...(startImageDataUrl
                ? { startImageDataUrl }
                : {}),
              ...(!startImageDataUrl && startImageSource
                ? { startImageSource }
                : {}),
            }),
          });
          const data = await res.json();
          if (!data.ok) {
            applyGenerateError(data);
            return;
          }
          if (typeof data.modelPrompt === "string" && data.modelPrompt) {
            setModelPromptPreview(data.modelPrompt);
            setBoostOpen(true);
          }
          if (data.promptBoost?.warnings?.length) {
            setBoostWarnings(data.promptBoost.warnings);
          }
          setPromptId(data.promptId);
          writeLastEngineFamily(kind);
          setStatus("queued");
          setJobProgress({
            percent: 12,
            stage: "queued",
            step: null,
            stepMax: null,
            phase: `Zadanie ${minimaxEngine.model} wysłane — odpytuję do gotowego MP4`,
            queuePending: 0,
            queueRunning: false,
            currentNodeId: null,
            currentNodeType: null,
            nodesDone: null,
            nodesTotal: null,
            executionStartMs: Date.now(),
            errorMessage: null,
            errorHint: null,
            errorLinkHref: null,
            errorLinkLabel: null,
          });
          return;
        }


        const submitWidth = orientedSize?.width ?? width;
        const submitHeight = orientedSize?.height ?? height;

        const baseBody: Record<string, unknown> = {
          kind,
          prompt,
          negativePrompt:
            kind === "video"
              ? negativePrompt.trim() ||
                (videoEngine === "wan" ? DEFAULT_WAN_NEGATIVE : DEFAULT_LTX_NEGATIVE)
              : imageSpec?.supportsNegative
                ? negativePrompt
                : "",
          model,
          width: submitWidth,
          height: submitHeight,
          seed,
          batch: kind === "image" ? batch : 1,
          upsample,
          ...(localVideoEngine ? { orientation: orientationMode } : {}),
        };

        const usePipeline =
          kind === "video" &&
          isChunkedVideoEngine(videoEngine) &&
          (Boolean(videoPlan?.chunkPlan?.chunked) || postRife || postUpscale);

        // ——— Wan: serwerowy pipeline (odcinki + opcjonalnie RIFE/upscale) ———
        if (usePipeline) {
          const plan = videoPlan!.chunkPlan!;
          setChunkInfo({
            index: 1,
            total: plan.chunkCount,
            label: plan.chunked
              ? `chunk 1/${plan.chunkCount} (serwer orkiestruje ${plan.chunkCount} odcinki + stitch${
                  postRife || postUpscale ? " + post" : ""
                })`
              : `1 chunk + post (${postRife ? "RIFE" : ""}${
                  postRife && postUpscale ? "+" : ""
                }${postUpscale ? "upscale" : ""})`,
          });
          setJobProgress({
            percent: 2,
            stage: "queued",
            step: null,
            stepMax: null,
            phase: `W kolejce — Wan 2.2 odcinek 1/${plan.chunkCount}`,
            queuePending: 0,
            queueRunning: false,
            currentNodeId: null,
            currentNodeType: null,
            nodesDone: null,
            nodesTotal: null,
            executionStartMs: Date.now(),
            errorMessage: null,
            errorHint: null,
            errorLinkHref: null,
            errorLinkLabel: null,
          });

          const body = {
            ...baseBody,
            durationSec,
            fps: snapWanFps(fps),
            startImage: startImage.trim(),
            videoEngine,
            postRife,
            postUpscale,
            ...(videoEngine === "wan" ? { maxPerChunk: wanChunkMax } : {}),
            ...(startImageSource ? { startImageSource } : {}),
          };

          const res = await fetch("/api/video/pipeline", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
          const data = await res.json();
          if (!data.ok) {
            applyGenerateError(data);
            return;
          }
          if (typeof data.modelPrompt === "string" && data.modelPrompt) {
            setModelPromptPreview(data.modelPrompt);
            setBoostOpen(true);
          }
          if (typeof data.modelNegative === "string") {
            setModelNegativePreview(data.modelNegative);
          }
          if (data.promptBoost?.warnings?.length) {
            setBoostWarnings(data.promptBoost.warnings);
          }
          if (data.chunkInfo) {
            setChunkInfo(
              data.chunkInfo as { index: number; total: number; label: string }
            );
          }
          setPipelineId(data.pipelineId as string);
          if (typeof data.promptId === "string") {
            setPromptId(data.promptId);
          }
          setStatus("queued");
          writeLastEngineFamily(kind);
          return;
        }

        // ——— Pojedyncze zadanie (obraz / LTX-2.5 / Wan w jednym odcinku) ———
        const body: Record<string, unknown> = { ...baseBody };
        if (kind === "video") {
          body.durationSec =
            videoEngine === "ltx" ? clampLtxDuration(durationSec) : durationSec;
          body.fps = videoEngine === "wan" ? snapWanFps(fps) : LTX_UI_LIMITS.defaultFps;
          body.startImage = startImage.trim();
          body.videoEngine = videoEngine;
          if (videoPlan?.chunkPlan?.chunks[0]) {
            body.ltxChunkLength = videoPlan.chunkPlan.chunks[0].length;
            body.ltxSaveTail = false;
            body.ltxChunkIndex = 0;
          }
          if (startImageSource) {
            body.startImageSource = startImageSource;
          }
        }
        const res = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!data.ok) {
          applyGenerateError(data);
          return;
        }
        if (typeof data.modelPrompt === "string" && data.modelPrompt) {
          setModelPromptPreview(data.modelPrompt);
          setBoostOpen(true);
        }
        if (typeof data.modelNegative === "string") {
          setModelNegativePreview(data.modelNegative);
        }
        if (data.promptBoost?.warnings?.length) {
          setBoostWarnings(data.promptBoost.warnings);
        }
        if (typeof data.nodesTotal === "number") {
          setNodesTotalHint(data.nodesTotal);
        }
        setPromptId(data.promptId);
        writeLastEngineFamily(kind);
        setJobProgress({
          percent: 5,
          stage: "queued",
          step: null,
          stepMax: null,
          phase: "W kolejce Comfy (następny)…",
          queuePending: 0,
          queueRunning: false,
          currentNodeId: null,
          currentNodeType: null,
          nodesDone: null,
          nodesTotal: typeof data.nodesTotal === "number" ? data.nodesTotal : null,
          executionStartMs: Date.now(),
          errorMessage: null,
          errorHint: null,
          errorLinkHref: null,
          errorLinkLabel: null,
        });
      } catch {
        setError("Błąd sieci");
        setStatus(null);
        setStartedAtMs(null);
      }
    });
  }

  const modelOptions: ImageModelOption[] = imageModels ?? [];

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <form onSubmit={onSubmit} className="studio-fade-in space-y-5">
        {kind === "video" ? (
          <div className="space-y-3">
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium uppercase tracking-[0.16em] text-stone-500">
                Silnik wideo
              </legend>
              <div className="flex flex-wrap gap-2">
                {VIDEO_ENGINE_OPTIONS.filter(
                  (opt) => !isMinimaxVideoEngine(opt.id)
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => applyVideoEngine(opt.id)}
                    className={[
                      "rounded-lg border px-3 py-2 text-left text-sm transition",
                      videoEngine === opt.id
                        ? "border-teal-400/50 bg-teal-400/10 text-teal-50"
                        : "border-studio-border bg-studio-surface text-stone-300 hover:border-studio-border-strong",
                    ].join(" ")}
                  >
                    <span className="block font-medium">{opt.label}</span>
                    <span className="mt-0.5 block text-[11px] text-stone-500">
                      {opt.blurb}
                    </span>
                  </button>
                ))}
              </div>
              <p className="pt-1 text-xs font-medium uppercase tracking-[0.16em] text-stone-500">
                MiniMax (chmura)
              </p>
              <div className="flex flex-wrap gap-2">
                {VIDEO_ENGINE_OPTIONS.filter((opt) =>
                  isMinimaxVideoEngine(opt.id)
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => applyVideoEngine(opt.id)}
                    className={[
                      "rounded-lg border px-3 py-2 text-left text-sm transition",
                      videoEngine === opt.id
                        ? "border-teal-400/50 bg-teal-400/10 text-teal-50"
                        : "border-studio-border bg-studio-surface text-stone-300 hover:border-studio-border-strong",
                    ].join(" ")}
                  >
                    <span className="block font-medium">{opt.label}</span>
                    <span className="mt-0.5 block text-[11px] text-stone-500">
                      {opt.blurb}
                    </span>
                  </button>
                ))}
              </div>
              {videoEngine === "wan" ? (
                <p className="rounded-lg border border-teal-400/20 bg-teal-400/5 px-3 py-2 text-[12px] leading-relaxed text-teal-100/85">
                  <strong className="font-medium text-teal-50">Wan 2.2 MoE</strong>{" "}
                  = high noise + low noise z LoRA lightx2v (4 kroki, CFG 1,
                  euler). Bez dźwięku. Odcinek 81 klatek @ 16 fps to około 2 minut
                  na Legionie; dłuższe wideo idzie odcinkami i jest sklejane.
                  Płynne 24 fps: RIFE po sklejeniu.
                </p>
              ) : videoEngine === "ltx" ? (
                <p className="rounded-lg border border-teal-400/20 bg-teal-400/5 px-3 py-2 text-[12px] leading-relaxed text-teal-100/85">
                  <strong className="font-medium text-teal-50">LTX-2.5</strong>{" "}
                  = obraz → wideo z dźwiękiem (mowa, efekty, muzyka z opisu), 24
                  fps, {LTX_UI_LIMITS.minDurationSec}–{LTX_UI_LIMITS.maxDurationSec}{" "}
                  s w jednym przejściu. Dwa etapy (pół rozdzielczości → upscale
                  latentu ×2). 5 s w 1152×768 to około minuty.
                </p>
              ) : minimaxEngine ? (
                <p className="rounded-lg border border-teal-400/20 bg-teal-400/5 px-3 py-2 text-[12px] leading-relaxed text-teal-100/85">
                  <span className="font-medium text-teal-50">
                    {minimaxEngine.model}
                  </span>{" "}
                  · {minimaxEngine.resolution} ·{" "}
                  {formatUsdPerSec(minimaxEngine.usdPerSec)} USD/s · 24 fps po
                  stronie modelu · {minimaxEngine.minDurationSec}–
                  {minimaxEngine.maxDurationSec} s · domyślnie{" "}
                  {minimaxEngine.defaultDurationSec} s (~
                  {minimaxEstimatedUsd(
                    minimaxEngine.id,
                    minimaxEngine.defaultDurationSec
                  ).toFixed(2)}{" "}
                  USD). Obraz startowy idzie jako pierwsza klatka. Comfy nie jest
                  wymagane. Klucz serwera:{" "}
                  <code className="text-teal-50">{MINIMAX_API_KEY_ENV}</code>{" "}
                  (pay-as-you-go, nie pakiet Hailuo).
                  {!minimaxConfigured ? (
                    <span className="mt-1 block text-amber-100/90">
                      Na tym serwerze nie ma {MINIMAX_API_KEY_ENV}. Ustaw zmienną
                      w Vercel (Production i Preview) i zrób redeploy.
                    </span>
                  ) : null}
                </p>
              ) : null}
            </fieldset>

            {localVideoEngine ? (
              <fieldset className="space-y-2">
                <legend className="text-xs font-medium uppercase tracking-[0.16em] text-stone-500">
                  Orientacja
                </legend>
                <div
                  className="grid grid-cols-3 gap-2"
                  role="group"
                  aria-label="Orientacja wideo"
                >
                  {VIDEO_ORIENTATION_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => applyOrientationMode(opt.id)}
                      className={[
                        "min-h-11 rounded-lg border px-3 py-2 text-center text-sm transition",
                        orientationMode === opt.id
                          ? "border-teal-400/50 bg-teal-400/10 text-teal-50"
                          : "border-studio-border bg-studio-surface text-stone-300 hover:border-studio-border-strong",
                      ].join(" ")}
                    >
                      <span className="block font-medium">{opt.label}</span>
                      <span className="mt-0.5 block text-[11px] text-stone-500">
                        {opt.blurb}
                      </span>
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-stone-500">
                  Aktualnie:{" "}
                  <span className="text-stone-400">
                    {resolvedOrientation === "portrait" ? "Pion" : "Poziom"}{" "}
                    {orientedSize
                      ? `${orientedSize.width}×${orientedSize.height}`
                      : ""}
                  </span>
                  {orientationMode === "auto"
                    ? startImageDims
                      ? " · z obrazu startowego"
                      : orientationLast
                        ? " · ostatni wybór (brak obrazu)"
                        : " · domyślnie poziom"
                    : null}
                  . LTX-2.5: 1152×768 / 768×1152 · Wan 2.2: 832×480 / 480×832.
                </p>
              </fieldset>
            ) : null}

            {videoEngine === "ltx" ? (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-studio-border bg-studio-surface px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={upsample}
                  onChange={(e) => setUpsample(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <span className="block text-sm text-stone-200">
                    Rozpisz prompt (Gemma 4)
                  </span>
                  <span className="block text-[11px] text-stone-500">
                    Model językowy w ComfyUI dopisuje ruch, kamerę i dźwięk na
                    podstawie obrazu startowego. Wyłącz, gdy prompt ma iść
                    dosłownie.
                  </span>
                </span>
              </label>
            ) : null}

            {videoEngine === "wan" ? (
              <>
                <p className="text-[11px] text-stone-500">
                  Prompt guard:{" "}
                  <span className="text-stone-400">{VIDEO_CAMERA_GUARD}</span>
                  . Negatyw domyślny: morphing hands / zoom-in / camera shake.
                </p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <label className="flex flex-1 cursor-pointer items-start gap-2.5 rounded-lg border border-studio-border bg-studio-surface px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={postRife}
                      onChange={(e) => setPostRife(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="block text-sm text-stone-200">
                        Smooth 24 (RIFE)
                      </span>
                      <span className="block text-[11px] text-stone-500">
                        Generacja @16 fps → RIFE 24 fps po sklejeniu.
                      </span>
                    </span>
                  </label>
                  <label className="flex flex-1 cursor-pointer items-start gap-2.5 rounded-lg border border-studio-border bg-studio-surface px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={postUpscale}
                      onChange={(e) => setPostUpscale(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="block text-sm text-stone-200">
                        Post upscale 2× (RealESRGAN)
                      </span>
                      <span className="block text-[11px] text-stone-500">
                        Szybciej i stabilniej niż generowanie od razu w 720p.
                      </span>
                    </span>
                  </label>
                </div>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium uppercase tracking-[0.16em] text-stone-500">
                    Długość odcinka (klatek)
                  </span>
                  <select
                    value={wanChunkMax}
                    onChange={(e) =>
                      setWanChunkMax(Number(e.target.value) as WanChunkLengthOption)
                    }
                    className="w-full rounded-lg border border-studio-border bg-studio-surface px-3 py-2 text-sm text-stone-200"
                  >
                    {WAN_CHUNK_LENGTH_OPTIONS.map((n) => (
                      <option key={n} value={n}>
                        {n}
                        {n === WAN_CHUNK_PREFERRED_FAST
                          ? " — zalecane 480p (5 s @ 16 fps)"
                          : n === WAN_CHUNK_QUALITY_720
                            ? " — bezpieczne 720p"
                            : n === WAN_CHUNK_SMOKE
                              ? " — krótki test"
                              : " — pośrednie"}
                      </option>
                    ))}
                  </select>
                  <span className="block text-[11px] text-stone-500">
                    Dłuższe wideo: 81 = mniej odcinków i mniej dryfu kolorów
                    między nimi.
                  </span>
                </label>
              </>
            ) : null}

            <label className="block text-xs font-medium uppercase tracking-[0.16em] text-stone-500">
              Obraz startowy
            </label>
            <div
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragEnter={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setDragOver(false);
              }}
                onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                void onPickFile(e.dataTransfer.files?.[0]);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`cursor-pointer rounded-xl border border-dashed px-4 py-6 transition ${
                dragOver
                  ? "border-teal-400/60 bg-teal-400/10"
                  : "border-studio-border-strong bg-studio-surface hover:border-teal-400/35"
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif,image/heic,image/heif,.heic,.heif"
                className="hidden"
                onChange={(e) => {
                  void onPickFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <div className="flex flex-col items-center gap-3 text-center sm:flex-row sm:text-left">
                {previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={previewUrl}
                    alt="Podgląd obrazu startowego"
                    className="h-24 w-24 shrink-0 rounded-lg object-cover"
                  />
                ) : (
                  <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-lg border border-studio-border bg-studio-inset text-xs text-stone-500">
                    Start
                  </div>
                )}
                <div className="min-w-0 space-y-1">
                  <p className="text-sm text-stone-200">
                    {uploadBusy
                      ? minimaxEngine
                        ? "Przygotowuję obraz startowy…"
                        : "Wgrywam do ComfyUI…"
                      : startImage
                        ? `Gotowe: ${startImage}`
                        : "Upuść obraz tutaj albo kliknij, by wybrać plik"}
                  </p>
                  <p className="text-xs text-stone-500">
                    PNG/JPEG/WebP/GIF → normalizacja (orientacja EXIF + max{" "}
                    {UPLOAD_MAX_EDGE}px). Z iPhone’a HEIC: spróbujemy zdekodować;
                    ProRAW/DNG — zapisz jako JPEG w Photos.
                  </p>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setGalleryOpen((v) => !v)}
                className="rounded-lg border border-studio-border px-3 py-2 text-sm text-stone-200 hover:border-teal-400/40 hover:text-teal-100"
              >
                {galleryOpen ? "Ukryj galerię" : "Z galerii"}
              </button>
            </div>

            {galleryOpen ? (
              <div className="rounded-xl border border-studio-border bg-studio-inset p-3">
                <p className="mb-2 text-xs uppercase tracking-[0.16em] text-stone-500">
                  Wybierz obraz startowy z Galerii
                </p>
                {galleryBusy ? (
                  <p className="text-sm text-stone-500">Ładuję…</p>
                ) : null}
                {galleryError ? (
                  <p className="text-sm text-amber-200/80">{galleryError}</p>
                ) : null}
                <ul className="grid max-h-56 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
                  {galleryItems.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        disabled={uploadBusy}
                        onClick={() => void importGalleryAsStart(item)}
                        className="group block w-full overflow-hidden rounded-lg border border-studio-border bg-studio-inset text-left hover:border-teal-400/50 disabled:opacity-50"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={item.url}
                          alt={item.name}
                          className="aspect-square w-full object-cover opacity-90 transition group-hover:opacity-100"
                        />
                        <span className="block truncate px-1.5 py-1 text-[10px] text-stone-500">
                          {item.name}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <Field label="Albo nazwa już w Comfy input">
              <input
                type="text"
                value={startImage}
                onChange={(e) => {
                  setStartImage(e.target.value);
                  setStartImageDataUrl(null);
                  setStartImageSource(null);
                  startFileRef.current = null;
                }}
                placeholder="np. start.png"
                className="w-full rounded-lg border border-studio-border bg-studio-surface px-3 py-2 text-sm"
              />
            </Field>
          </div>
        ) : null}

        <div>
          <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.16em] text-stone-500">
            Prompt
          </label>
          <textarea
            required
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={5}
            className="w-full resize-y rounded-lg border border-studio-border bg-studio-surface px-3 py-2.5 text-sm text-stone-100 outline-none ring-teal-400/0 transition focus:border-teal-400/40 focus:ring-2 focus:ring-teal-400/20"
            placeholder={
              kind === "video"
                ? "Opis ruchu, kamery i dźwięku po polsku (tłumaczymy na EN)…"
                : "Opisz obraz po polsku…"
            }
          />
          {prompt.trim() ? (
            <details
              open={boostOpen}
              onToggle={(e) => setBoostOpen((e.target as HTMLDetailsElement).open)}
              className="mt-2 rounded-lg border border-studio-border bg-studio-inset px-3 py-2"
            >
              <summary className="cursor-pointer select-none text-xs text-stone-400">
                Prompt do modelu (EN)
                {boostBusy ? (
                  <span className="ml-2 text-stone-600">aktualizuję…</span>
                ) : null}
              </summary>
              <p className="mt-2 whitespace-pre-wrap font-mono text-[12px] leading-relaxed text-stone-300">
                {modelPromptPreview || "—"}
              </p>
              {kind === "image" &&
              modelNegativePreview &&
              modelNegativePreview !== negativePrompt.trim() ? (
                <p className="mt-2 text-[11px] leading-relaxed text-stone-500">
                  <span className="uppercase tracking-wider text-stone-600">
                    Negatyw (EN):{" "}
                  </span>
                  {modelNegativePreview}
                </p>
              ) : null}
              {boostWarnings.length > 0 ? (
                <p className="mt-2 text-[11px] text-amber-200/80" role="status">
                  {boostWarnings.join(" ")}
                </p>
              ) : null}
            </details>
          ) : null}
        </div>

        {kind === "image" && imageSpec?.supportsUpsample ? (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-studio-border bg-studio-surface px-3 py-2.5">
            <input
              type="checkbox"
              checked={upsample}
              onChange={(e) => setUpsample(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              <span className="block text-sm text-stone-200">
                Rozpisz prompt (Qwen 3.5 9B)
              </span>
              <span className="block text-[11px] text-stone-500">
                Upsampler FLUX 3 zamienia krótki opis na szczegółowy (+2–3 s).
                Wyłącz, gdy prompt ma iść dosłownie.
              </span>
            </span>
          </label>
        ) : null}

        {(kind === "image" && imageSpec?.supportsNegative) ||
        (kind === "video" && !minimaxEngine) ? (
          <div>
            <label className="mb-1.5 block text-xs font-medium uppercase tracking-[0.16em] text-stone-500">
              Negatyw
            </label>
            <textarea
              value={negativePrompt}
              onChange={(e) => setNegativePrompt(e.target.value)}
              rows={kind === "video" ? 3 : 2}
              placeholder={
                kind === "video"
                  ? videoEngine === "wan"
                    ? DEFAULT_WAN_NEGATIVE
                    : DEFAULT_LTX_NEGATIVE
                  : DEFAULT_MOSS_NEGATIVE
              }
              className="w-full resize-y rounded-lg border border-studio-border bg-studio-surface px-3 py-2.5 text-sm text-stone-100 outline-none focus:border-teal-400/40 focus:ring-2 focus:ring-teal-400/20"
            />
            {kind === "video" ? (
              <p className="mt-1 text-[11px] text-stone-500">
                {videoEngine === "wan"
                  ? "Puste = domyślny negatyw Wan (ręce / zoom / drgania kamery)."
                  : "Puste = domyślny negatyw LTX-2.5 (gra wideo, kreskówka, brzydota)."}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          {kind === "video" && !minimaxEngine ? null : minimaxEngine ? (
            <Field label="Model">
              <p className="rounded-lg border border-studio-border bg-studio-surface px-3 py-2 text-sm text-stone-200">
                {minimaxEngine.model} · {minimaxEngine.resolution} ·{" "}
                {formatUsdPerSec(minimaxEngine.usdPerSec)} USD/s
              </p>
            </Field>
          ) : (
          <Field label="Model">
            <select
              value={model}
              onChange={(e) => {
                setModel(e.target.value);
              }}
              className="w-full rounded-lg border border-studio-border bg-studio-input px-3 py-2 text-sm"
            >
              {modelOptions.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            {imageSpec ? (
              <span className="mt-1 block text-[11px] text-stone-500">
                {imageSpec.blurb}
              </span>
            ) : null}
          </Field>
          )}
          {minimaxEngine ? null : (
          <Field label="Seed (−1 = losowy)">
            <input
              type="number"
              value={seed}
              onChange={(e) => setSeed(Number(e.target.value))}
              className="w-full rounded-lg border border-studio-border bg-studio-surface px-3 py-2 text-sm"
            />
          </Field>
          )}
          {kind === "image" ? (
            <fieldset className="space-y-2 sm:col-span-2">
              <legend className="text-xs font-medium uppercase tracking-[0.16em] text-stone-500">
                Format
              </legend>
              <div
                className="grid grid-cols-2 gap-2 sm:grid-cols-4"
                role="group"
                aria-label="Format obrazu"
              >
                {[...IMAGE_FORMAT_PRESETS, IMAGE_FORMAT_CUSTOM].map((opt) => {
                  const selected = imageFormat === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => applyImageFormat(opt.id)}
                      className={[
                        "min-h-11 rounded-lg border px-3 py-2 text-center text-sm transition",
                        selected
                          ? "border-teal-400/50 bg-teal-400/10 text-teal-50"
                          : "border-studio-border bg-studio-surface text-stone-300 hover:border-studio-border-strong",
                      ].join(" ")}
                    >
                      <span className="block font-medium">{opt.label}</span>
                      <span className="mt-0.5 block text-[11px] text-stone-500">
                        {opt.blurb}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ) : null}
          {minimaxEngine ? null : (
          <>
          <Field
            label={orientedSize ? "Szerokość (z orientacji)" : "Szerokość"}
          >
            <input
              type="number"
              min={kind === "image" ? IMAGE_DIMENSION_MIN : 256}
              max={kind === "video" ? videoLimits.maxWidth : IMAGE_DIMENSION_MAX}
              step={
                kind === "video"
                  ? videoEngine === "wan"
                    ? 16
                    : 64
                  : IMAGE_DIMENSION_STEP
              }
              value={orientedSize?.width ?? width}
              disabled={Boolean(orientedSize)}
              onChange={(e) => {
                setWidth(Number(e.target.value));
                if (kind === "image") setImageFormat("custom");
              }}
              className="w-full rounded-lg border border-studio-border bg-studio-surface px-3 py-2 text-sm disabled:opacity-60"
            />
          </Field>
          <Field
            label={orientedSize ? "Wysokość (z orientacji)" : "Wysokość"}
          >
            <input
              type="number"
              min={kind === "image" ? IMAGE_DIMENSION_MIN : 256}
              max={kind === "video" ? videoLimits.maxHeight : IMAGE_DIMENSION_MAX}
              step={
                kind === "video"
                  ? videoEngine === "wan"
                    ? 16
                    : 64
                  : IMAGE_DIMENSION_STEP
              }
              value={orientedSize?.height ?? height}
              disabled={Boolean(orientedSize)}
              onChange={(e) => {
                setHeight(Number(e.target.value));
                if (kind === "image") setImageFormat("custom");
              }}
              className="w-full rounded-lg border border-studio-border bg-studio-surface px-3 py-2 text-sm disabled:opacity-60"
            />
          </Field>
          </>
          )}
          {kind === "image" ? (
            <Field label="Batch">
              <input
                type="number"
                min={1}
                max={4}
                value={batch}
                onChange={(e) => setBatch(Number(e.target.value))}
                className="w-full rounded-lg border border-studio-border bg-studio-surface px-3 py-2 text-sm"
              />
            </Field>
          ) : (
            <>
              <Field
                label={
                  minimaxEngine
                    ? `Czas (s, ${minimaxEngine.minDurationSec}–${minimaxEngine.maxDurationSec})`
                    : videoEngine === "ltx"
                      ? `Czas (s, ${LTX_UI_LIMITS.minDurationSec}–${LTX_UI_LIMITS.maxDurationSec}, 24 fps)`
                      : `Czas zadany (s, max ${durationInputMax} @ ${fps} FPS)`
                }
              >
                <input
                  type="number"
                  min={
                    minimaxEngine
                      ? minimaxEngine.minDurationSec
                      : 1
                  }
                  max={durationInputMax}
                  step={minimaxEngine || videoEngine === "ltx" ? 1 : 0.5}
                  value={durationSec}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setDurationSec(
                      minimaxEngine
                        ? clampMinimaxDuration(minimaxEngine.id, next)
                        : videoEngine === "ltx"
                          ? clampLtxDuration(next)
                          : Math.min(next, durationInputMax)
                    );
                  }}
                  className="w-full rounded-lg border border-studio-border bg-studio-surface px-3 py-2 text-sm"
                />
              </Field>
              {minimaxEngine ? (
                <p className="text-[11px] text-stone-500 sm:col-span-2">
                  Szacunek ~{minimaxEstimatedUsd(minimaxEngine.id, durationSec).toFixed(2)} USD
                  ({formatUsdPerSec(minimaxEngine.usdPerSec)} USD/s,{" "}
                  {minimaxEngine.resolution}). Negatyw, steps, CFG, RIFE i upscale nie
                  idą do API.
                </p>
              ) : null}
              {videoEngine === "wan" ? (
                <Field label="FPS (16 | 24)">
                  <select
                    value={snapWanFps(fps)}
                    onChange={(e) => setFps(Number(e.target.value))}
                    className="w-full rounded-lg border border-studio-border bg-studio-input px-3 py-2 text-sm"
                  >
                    {WAN_FPS_OPTIONS.map((f) => (
                      <option key={f} value={f}>
                        {f} fps
                        {f === 24
                          ? " · więcej odcinków; płynniej daje RIFE"
                          : " · natywne Wan"}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}
            </>
          )}
        </div>

        {kind === "video" && videoPlan ? (
          <div className="space-y-1.5 text-sm">
            {minimaxEngine ? (
              <p className="text-stone-200">
                Jedno wywołanie{" "}
                <span className="font-mono text-teal-100">
                  {videoPlan.effectiveDurationSec}s
                </span>{" "}
                · {minimaxEngine.model} · {minimaxEngine.resolution} ·{" "}
                {formatUsdPerSec(minimaxEngine.usdPerSec)} USD/s · ~
                {minimaxEstimatedUsd(
                  minimaxEngine.id,
                  videoPlan.effectiveDurationSec
                ).toFixed(2)}{" "}
                USD.
                Obraz wyznacza kadr. MP4 jest ściągany do galerii, zanim link wygaśnie.
              </p>
            ) : (
            <p className="text-stone-200">
              Wyjdzie{" "}
              <span className="font-mono text-teal-100">
                {videoPlan.effectiveDurationSec}s
              </span>{" "}
              (
              <span className="font-mono">{videoPlan.frames}</span> klatek @{" "}
              <span className="font-mono">{videoPlan.fps}</span> FPS)
              {isChunkedVideoEngine(videoEngine) &&
              videoPlan.chunkPlan?.chunked ? (
                <span className="text-teal-100/80">
                  {" "}
                  · {videoPlan.chunkPlan.chunkCount} odcinków (overlap{" "}
                  {videoPlan.chunkPlan.overlap} + sklejanie)
                </span>
              ) : videoEngine === "wan" ? (
                <span className="text-stone-500">
                  {" "}
                  · 1 odcinek · Wan 4n+1 (≤{WAN_UI_LIMITS.maxLength})
                </span>
              ) : videoEngine === "ltx" ? (
                <span className="text-stone-500">
                  {" "}
                  · jedno przejście · z dźwiękiem
                </span>
              ) : null}
            </p>
            )}
            {videoPlan.durationClamped && !minimaxEngine ? (
              <p className="text-amber-200/85">
                Zadany czas przekracza max{" "}
                {isChunkedVideoEngine(videoEngine)
                  ? videoLimits.maxDurationSec
                  : videoPlan.maxDurationAtFps}
                s
                {isChunkedVideoEngine(videoEngine)
                  ? ` (odcinki ≤${WAN_UI_LIMITS.maxLength} klatek)`
                  : ` przy ${videoPlan.fps} FPS`}{" "}
                — wysyłamy {videoPlan.frames} klatek /{" "}
                {videoPlan.effectiveDurationSec}s
                {videoPlan.chunkPlan?.chunked
                  ? ` w ${videoPlan.chunkPlan.chunkCount} odcinkach`
                  : ""}
                .
              </p>
            ) : null}
            {videoLimitsNote ? (
              <p className="text-stone-500">{videoLimitsNote}</p>
            ) : null}
            <p className="text-stone-500">
              {minimaxEngine ? (
                <>
                  Obraz startowy jest pierwszą klatką (pole{" "}
                  <code className="text-stone-400">image_url</code> /{" "}
                  <code className="text-stone-400">first_frame</code>
                  ). {minimaxUiLimits(minimaxEngine.id).note}
                </>
              ) : (
                <>
                  Start frame w Comfy <code className="text-stone-400">input</code>{" "}
                  — upload / „Z galerii”.{" "}
                  {videoEngine === "wan" ? WAN_UI_LIMITS.note : LTX_UI_LIMITS.note}
                </>
              )}
            </p>
            {videoRisky ? (
              <p className="text-amber-200/85">
                {videoEngine === "wan"
                  ? `Uwaga VRAM (~16 GB): 720p jest wolne — lepiej 480p + RealESRGAN×2 + RIFE. Odcinek max ${wanChunkMax} (480p ${WAN_UI_LIMITS.maxLength}; 720p ${WAN_UI_LIMITS.comfortLength720}).`
                  : `Uwaga VRAM (~16 GB): ponad ${LTX_UI_LIMITS.comfortDurationSec} s w rozdzielczości wyższej niż 1152×768 może zabraknąć pamięci.`}
              </p>
            ) : null}
            {videoEngine === "wan" && (postRife || postUpscale) ? (
              <p className="text-teal-100/75">
                Post:{" "}
                {postRife ? `RIFE ${fps}→24` : null}
                {postRife && postUpscale ? " + " : null}
                {postUpscale ? "RealESRGAN×2" : null}
                {" "}
                po sklejeniu (pomijane, gdy brak węzłów w ComfyUI).
              </p>
            ) : null}
            {localVideoEngine ? (
              <p className="text-amber-200/70">{IMAGE_VIDEO_RAM_TIP}</p>
            ) : null}
          </div>
        ) : null}

        {error || errorDetail ? (
          <div className="space-y-1.5 rounded-lg border border-rose-400/25 bg-rose-500/10 px-3 py-2.5" role="alert">
            <p className="text-sm text-rose-200">
              {errorDetail?.message ?? error}
            </p>
            {errorDetail?.hint ? (
              <p className="text-sm text-rose-100/70">{errorDetail.hint}</p>
            ) : null}
            {errorDetail?.details ? (
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-studio-inset p-2 font-mono text-[11px] leading-snug text-rose-100/80">
                {errorDetail.details}
              </pre>
            ) : null}
            {errorDetail?.linkHref ? (
              <a
                href={errorDetail.linkHref}
                target="_blank"
                rel="noreferrer"
                className="inline-block text-sm text-teal-200 underline-offset-2 hover:underline"
              >
                {errorDetail.linkLabel ?? errorDetail.linkHref}
              </a>
            ) : null}
          </div>
        ) : null}

        {pollWarning && !error ? (
          <p className="rounded-lg border border-amber-400/25 bg-amber-400/5 px-3 py-2 text-sm text-amber-100/90">
            {pollWarning}
          </p>
        ) : null}

        {engineFreeNote && !error ? (
          <p
            className="rounded-lg border border-teal-400/20 bg-teal-400/5 px-3 py-2 text-sm text-teal-100/85"
            role="status"
          >
            {engineFreeNote}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={pending || uploadBusy}
            className="studio-cta rounded-lg bg-teal-400 px-5 py-2.5 text-sm font-semibold text-studio-cta-fg transition hover:bg-teal-300 disabled:opacity-60"
          >
            {pending
              ? chunkInfo
                ? `Chunk ${chunkInfo.index}/${chunkInfo.total}…`
                : "Kolejkuję…"
              : pipelineId && status && status !== "completed" && status !== "failed"
                ? chunkInfo
                  ? `Pipeline ${chunkInfo.index}/${chunkInfo.total}…`
                  : "Pipeline…"
                : kind === "video"
                  ? "Generuj wideo"
                  : "Generuj obraz"}
          </button>
          <Link
            href="/gallery"
            className="text-sm text-stone-400 underline-offset-2 hover:text-stone-200 hover:underline"
          >
            Galeria
          </Link>
        </div>
      </form>

      <div className="studio-fade-in-delayed space-y-4">
        <p className="text-xs font-medium uppercase tracking-[0.16em] text-stone-500">
          Podgląd
        </p>
        <div className="relative min-h-[280px] overflow-hidden rounded-xl border border-dashed border-studio-border bg-gradient-to-br from-studio-surface to-transparent p-4">
          {status || pending ? (
            <GenerationProgressPanel
              status={status}
              promptId={promptId}
              pipelineId={pipelineId}
              progress={displayProgress}
              nodesTotalHint={nodesTotalHint}
              startedAtMs={startedAtMs}
              nowMs={nowMs}
              chunkInfo={chunkInfo}
            />
          ) : (
            <p className="text-sm text-stone-500">
              {minimaxEngine
                ? "Wynik MiniMax pojawi się tutaj. Klip jest zapisywany w galerii, nie jako sam zdalny link."
                : "Wynik pojawi się tutaj po zakończeniu joba w ComfyUI."}
            </p>
          )}
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {outputs.map((o) => {
              const q = new URLSearchParams({
                filename: o.filename,
                subfolder: o.subfolder || "",
                type: o.type || "output",
              });
              const src = o.url || `/api/comfy-view?${q.toString()}`;
              const isVideo = /\.(mp4|webm|mov)$/i.test(o.filename);
              return (
                <div
                  key={`${o.subfolder}/${o.filename}`}
                  className="space-y-2 overflow-hidden rounded-lg"
                >
                  {isVideo ? (
                    <video
                      src={src}
                      controls
                      playsInline
                      preload="metadata"
                      className="w-full bg-studio-media"
                    />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={src} alt={o.filename} className="w-full object-cover" />
                  )}
                  <a
                    href={src}
                    download={o.filename}
                    className="inline-block text-xs text-teal-200/90 underline-offset-2 hover:underline"
                  >
                    Pobierz {o.filename}
                  </a>
                </div>
              );
            })}
          </div>
          {status === "completed" && outputs.length > 0 ? (
            <div className="mt-4 space-y-2 rounded-lg border border-teal-400/20 bg-teal-400/5 px-3 py-3">
              <p className="text-sm text-teal-100/90">
                {minimaxEngine
                  ? "MP4 jest w galerii (ściągnięty, zanim link MiniMax wygaśnie)."
                  : "Zapisane w output ComfyUI — widać je w Galerii (historia / katalog output)."}
              </p>
              <Link
                href="/gallery"
                className="inline-flex rounded-lg bg-teal-400 px-3 py-1.5 text-sm font-semibold text-studio-cta-fg hover:bg-teal-300"
              >
                Otwórz Galerię
              </Link>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-medium uppercase tracking-[0.16em] text-stone-500">
        {label}
      </span>
      {children}
    </label>
  );
}

function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}:${String(r).padStart(2, "0")}` : `${r}s`;
}

function GenerationProgressPanel({
  status,
  promptId,
  pipelineId,
  progress,
  nodesTotalHint,
  startedAtMs,
  nowMs,
  chunkInfo,
}: {
  status: string | null;
  promptId: string | null;
  pipelineId: string | null;
  progress: JobProgress | null;
  nodesTotalHint: number | null;
  startedAtMs: number | null;
  nowMs: number;
  chunkInfo: { index: number; total: number; label: string } | null;
}) {
  const nodesTotal = progress?.nodesTotal ?? nodesTotalHint;
  const nodesDone = progress?.nodesDone;
  const start = startedAtMs;
  const elapsed = start ? nowMs - start : null;

  // Pipeline już mapuje % na całe pasmo — nie dubluj chunków w UI.
  let percent = progress?.percent ?? null;
  if (percent == null && status === "queued") percent = 5;
  if (
    percent == null &&
    status === "running" &&
    nodesTotal &&
    nodesDone != null
  ) {
    percent = Math.min(95, Math.round((nodesDone / nodesTotal) * 100));
  }
  // Bez sztucznego climb z elapsed (kłamliwe ~25% / rosnące %).
  if (status === "completed") percent = 100;
  if (status === "failed") percent = 100;

  const indeterminate =
    percent == null && (status === "running" || status === "queued");
  const width = percent != null ? `${percent}%` : indeterminate ? "40%" : "0%";
  // progress.phase ma sampling i/N; chunkInfo.label bywa ogólny — preferuj phase
  const phaseLabel = progress?.phase || chunkInfo?.label || status || "…";

  return (
    <div className="mb-3 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm text-stone-400">
          Status:{" "}
          <span className="text-teal-200">{phaseLabel}</span>
        </p>
        <p className="font-mono text-xs text-stone-500">
          {percent != null ? `${percent}%` : indeterminate ? "…" : "—"}
          {progress?.step != null && progress.stepMax
            ? ` · step ${progress.step}/${progress.stepMax}`
            : null}
          {elapsed != null ? ` · ${formatElapsed(elapsed)}` : null}
        </p>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-studio-track">
        <div
          className={[
            "h-full rounded-full bg-teal-400 transition-[width] duration-500",
            indeterminate ? "animate-pulse" : "",
            status === "failed" ? "!bg-rose-400" : "",
          ].join(" ")}
          style={{ width }}
        />
      </div>
      <dl className="grid gap-1 text-[11px] text-stone-500 sm:grid-cols-2">
        {chunkInfo ? (
          <div>
            <dt className="inline text-stone-600">chunk · </dt>
            <dd className="inline font-mono text-stone-400">
              {chunkInfo.index}/{chunkInfo.total}
            </dd>
          </div>
        ) : null}
        {pipelineId ? (
          <div className="sm:col-span-2">
            <dt className="inline text-stone-600">pipeline · </dt>
            <dd className="inline font-mono text-stone-400">{pipelineId}</dd>
          </div>
        ) : null}
        {promptId ? (
          <div>
            <dt className="inline text-stone-600">prompt_id · </dt>
            <dd className="inline font-mono text-stone-400">{promptId}</dd>
          </div>
        ) : null}
        {nodesTotal != null ? (
          <div>
            <dt className="inline text-stone-600">nody · </dt>
            <dd className="inline font-mono text-stone-400">
              {nodesDone != null ? `${nodesDone}/` : ""}
              {nodesTotal}
            </dd>
          </div>
        ) : null}
        {progress?.currentNodeId || progress?.currentNodeType ? (
          <div className="sm:col-span-2">
            <dt className="inline text-stone-600">node · </dt>
            <dd className="inline font-mono text-stone-400">
              {progress.currentNodeType ?? "?"}
              {progress.currentNodeId ? ` (#${progress.currentNodeId})` : ""}
            </dd>
          </div>
        ) : null}
        {progress && (progress.queuePending > 0 || progress.queueRunning) ? (
          <div>
            <dt className="inline text-stone-600">kolejka · </dt>
            <dd className="inline text-stone-400">
              {progress.queueRunning ? "running" : "pending"}
              {progress.queuePending > 0
                ? ` · pending ${progress.queuePending}`
                : ""}
            </dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}
