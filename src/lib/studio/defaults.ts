/** Najdłuższy opis obrazu, filmu albo ujęcia. Modele czytają całość, to limit samego panelu. */
export const PROMPT_MAX = 20_000;

/**
 * Dopisek do negatywu MOSS-Image. Szablon i tak zaczyna od
 * „worst quality, bad anatomy, watermark, jpeg artifact”.
 */
export const DEFAULT_MOSS_NEGATIVE =
  "blurry, deformed hands, extra fingers, plastic skin, oversaturated";

/** Domyślny negatyw LTX-2.5 (z oficjalnego szablonu Lightricks / Comfy-Org). */
export const DEFAULT_LTX_NEGATIVE =
  "pc game, console game, video game, cartoon, childish, ugly";

/** Domyślny negatyw Wan 2.2 — ręce, zoom, shake kamery. */
export const DEFAULT_WAN_NEGATIVE =
  "low quality, worst quality, deformed, static, blurry, subtitles, watermark, bad anatomy, motionless, morphing hands, deformed hands, extra fingers, zoom-in, camera zoom, approach zoom, camera shake, shaky camera, abrupt zoom, dutch angle";

/** Guard do promptu wideo — stabilna kamera / kadr. */
export const VIDEO_CAMERA_GUARD = "static camera, medium shot";

export const VIDEO_CAMERA_GUARD_NEG_HINT =
  "morphing hands, zoom-in, camera shake";
