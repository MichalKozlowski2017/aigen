/**
 * Orientacja wideo (Pion / Poziom / Auto).
 * Wan 2.2: 832×480 / 480×832 · LTX-2.5: 1152×768 / 768×1152.
 */
import { LTX_UI_LIMITS, WAN_UI_LIMITS } from "./video-engines";

export type VideoOrientationMode = "auto" | "portrait" | "landscape";
export type VideoOrientationResolved = "portrait" | "landscape";

export const VIDEO_ORIENTATION_STORAGE_KEY = "aigen.videoOrientation";
export const VIDEO_ORIENTATION_LAST_KEY = "aigen.videoOrientationLast";

export const VIDEO_ORIENTATION_OPTIONS: {
  id: VideoOrientationMode;
  label: string;
  blurb: string;
}[] = [
  { id: "auto", label: "Auto", blurb: "z obrazu startowego" },
  { id: "portrait", label: "Pion", blurb: "9:16" },
  { id: "landscape", label: "Poziom", blurb: "16:9" },
];

export function parseVideoOrientationMode(
  raw: string | null | undefined
): VideoOrientationMode {
  if (raw === "portrait" || raw === "landscape" || raw === "auto") return raw;
  return "auto";
}

export function parseVideoOrientationResolved(
  raw: string | null | undefined
): VideoOrientationResolved | null {
  if (raw === "portrait" || raw === "landscape") return raw;
  return null;
}

/**
 * Auto: z wymiarów obrazu / canvas gdy dostępne, inaczej lastExplicit, inaczej poziom.
 * Pion / Poziom: wymuszone.
 */
export function resolveVideoOrientation(options: {
  mode: VideoOrientationMode;
  width?: number;
  height?: number;
  lastExplicit?: VideoOrientationResolved | null;
}): VideoOrientationResolved {
  if (options.mode === "portrait") return "portrait";
  if (options.mode === "landscape") return "landscape";
  const w = options.width ?? 0;
  const h = options.height ?? 0;
  if (w > 0 && h > 0) {
    return h > w ? "portrait" : "landscape";
  }
  return options.lastExplicit ?? "landscape";
}

/** Silniki lokalne, które mają stałe pary wymiarów pion / poziom. */
export type OrientedVideoEngine = "ltx" | "wan";

/** Kanoniczny rozmiar dla silnika i orientacji. LTX-2.5: co 64 px, Wan 2.2: 480p. */
export function videoSizeForOrientation(
  engine: OrientedVideoEngine,
  orientation: VideoOrientationResolved
): { width: number; height: number } {
  const base =
    engine === "ltx"
      ? { long: LTX_UI_LIMITS.defaultWidth, short: LTX_UI_LIMITS.defaultHeight }
      : { long: WAN_UI_LIMITS.defaultWidth, short: WAN_UI_LIMITS.defaultHeight };
  return orientation === "portrait"
    ? { width: base.short, height: base.long }
    : { width: base.long, height: base.short };
}

/**
 * Rozwiązuje orientację i dobiera parę wymiarów silnika.
 * UI i API: Pion/Poziom wymuszają wymiary nawet gdy width/height się nie zgadzają.
 */
export function applyVideoOrientationSize(options: {
  engine: OrientedVideoEngine;
  orientation?: VideoOrientationMode;
  width?: number;
  height?: number;
  lastExplicit?: VideoOrientationResolved | null;
}): {
  orientation: VideoOrientationResolved;
  width: number;
  height: number;
  portrait: boolean;
} {
  const mode = options.orientation ?? "auto";
  const orientation = resolveVideoOrientation({
    mode,
    width: options.width,
    height: options.height,
    lastExplicit: options.lastExplicit,
  });
  const size = videoSizeForOrientation(options.engine, orientation);
  return {
    orientation,
    width: size.width,
    height: size.height,
    portrait: orientation === "portrait",
  };
}
