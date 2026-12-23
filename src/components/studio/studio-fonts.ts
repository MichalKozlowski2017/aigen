import { IBM_Plex_Mono, IBM_Plex_Sans, Syne } from "next/font/google";

/** Syne: tylko logo i pojedyncze tytuły. */
export const studioDisplay = Syne({
  subsets: ["latin", "latin-ext"],
  variable: "--font-studio-display",
  weight: ["600", "700"],
});

export const studioSans = IBM_Plex_Sans({
  subsets: ["latin", "latin-ext"],
  variable: "--font-studio-sans",
  weight: ["400", "500", "600"],
});

/** Plex Mono: metryczka wyniku (seed, wymiary, numer klatki). */
export const studioMono = IBM_Plex_Mono({
  subsets: ["latin", "latin-ext"],
  variable: "--font-studio-mono",
  weight: ["400", "500"],
});
