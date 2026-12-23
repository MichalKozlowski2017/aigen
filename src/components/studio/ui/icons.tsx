import type { SVGProps } from "react";

/** Własne ikony liniowe: siatka 20 px, kreska 1,5, zaokrąglone końce. */
function Svg({ children, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

type P = SVGProps<SVGSVGElement>;

export const IconImage = (p: P) => (
  <Svg {...p}>
    <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2" />
    <circle cx="7" cy="8" r="1.25" />
    <path d="m3.5 14 3.75-3.5 3 2.5 2.5-2 3.75 3.25" />
  </Svg>
);

export const IconFilm = (p: P) => (
  <Svg {...p}>
    <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2" />
    <path d="M8.25 7.6v4.8L12.4 10 8.25 7.6Z" />
  </Svg>
);

export const IconGrid = (p: P) => (
  <Svg {...p}>
    <rect x="3" y="3" width="5.75" height="5.75" rx="1.25" />
    <rect x="11.25" y="3" width="5.75" height="5.75" rx="1.25" />
    <rect x="3" y="11.25" width="5.75" height="5.75" rx="1.25" />
    <rect x="11.25" y="11.25" width="5.75" height="5.75" rx="1.25" />
  </Svg>
);

export const IconSliders = (p: P) => (
  <Svg {...p}>
    <path d="M3 6h7.5M14.5 6H17M3 14h2.5M9.5 14H17" />
    <circle cx="12.5" cy="6" r="2" />
    <circle cx="7.5" cy="14" r="2" />
  </Svg>
);

export const IconMore = (p: P) => (
  <Svg {...p}>
    <circle cx="4.5" cy="10" r="1" />
    <circle cx="10" cy="10" r="1" />
    <circle cx="15.5" cy="10" r="1" />
  </Svg>
);

export const IconSun = (p: P) => (
  <Svg {...p}>
    <circle cx="10" cy="10" r="3.25" />
    <path d="M10 2.5v1.75M10 15.75v1.75M2.5 10h1.75M15.75 10h1.75M4.7 4.7l1.25 1.25M14.05 14.05l1.25 1.25M4.7 15.3l1.25-1.25M14.05 5.95l1.25-1.25" />
  </Svg>
);

export const IconMoon = (p: P) => (
  <Svg {...p}>
    <path d="M16.5 11.75A6.75 6.75 0 0 1 8.25 3.5a6.75 6.75 0 1 0 8.25 8.25Z" />
  </Svg>
);

export const IconClose = (p: P) => (
  <Svg {...p}>
    <path d="m5 5 10 10M15 5 5 15" />
  </Svg>
);

export const IconDownload = (p: P) => (
  <Svg {...p}>
    <path d="M10 3v9.5M6.25 9 10 12.75 13.75 9M3.75 16.5h12.5" />
  </Svg>
);

export const IconRepeat = (p: P) => (
  <Svg {...p}>
    <path d="M4 9a6 6 0 0 1 10.4-3.9L16 6.75" />
    <path d="M16 3.25v3.5h-3.5M16 11a6 6 0 0 1-10.4 3.9L4 13.25" />
    <path d="M4 16.75v-3.5h3.5" />
  </Svg>
);

export const IconDice = (p: P) => (
  <Svg {...p}>
    <rect x="3" y="3" width="14" height="14" rx="3" />
    <circle cx="7" cy="7" r="0.6" fill="currentColor" />
    <circle cx="13" cy="13" r="0.6" fill="currentColor" />
    <circle cx="10" cy="10" r="0.6" fill="currentColor" />
    <circle cx="13" cy="7" r="0.6" fill="currentColor" />
    <circle cx="7" cy="13" r="0.6" fill="currentColor" />
  </Svg>
);

export const IconUse = (p: P) => (
  <Svg {...p}>
    <path d="M16.5 10.5V15a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 15V5A1.5 1.5 0 0 1 5 3.5h4.5" />
    <path d="M17 3 9.5 10.5M9.5 6.5v4h4" />
  </Svg>
);

export const IconCompare = (p: P) => (
  <Svg {...p}>
    <rect x="2.75" y="4" width="6" height="12" rx="1.25" />
    <rect x="11.25" y="4" width="6" height="12" rx="1.25" />
  </Svg>
);

export const IconExpand = (p: P) => (
  <Svg {...p}>
    <path d="M3.5 7.5v-4h4M16.5 7.5v-4h-4M3.5 12.5v4h4M16.5 12.5v4h-4" />
  </Svg>
);

export const IconChevronLeft = (p: P) => (
  <Svg {...p}>
    <path d="M12.25 4.5 6.75 10l5.5 5.5" />
  </Svg>
);

export const IconChevronRight = (p: P) => (
  <Svg {...p}>
    <path d="m7.75 4.5 5.5 5.5-5.5 5.5" />
  </Svg>
);

export const IconChevronDown = (p: P) => (
  <Svg {...p}>
    <path d="m4.5 7.75 5.5 5.5 5.5-5.5" />
  </Svg>
);

export const IconPlus = (p: P) => (
  <Svg {...p}>
    <path d="M10 4v12M4 10h12" />
  </Svg>
);

export const IconMinus = (p: P) => (
  <Svg {...p}>
    <path d="M4 10h12" />
  </Svg>
);

export const IconLock = (p: P) => (
  <Svg {...p}>
    <rect x="4.25" y="9" width="11.5" height="8" rx="1.75" />
    <path d="M6.75 9V6.75a3.25 3.25 0 0 1 6.5 0V9" />
  </Svg>
);

export const IconUpload = (p: P) => (
  <Svg {...p}>
    <path d="M10 13V3.5M6.25 7.25 10 3.5l3.75 3.75M3.75 16.5h12.5" />
  </Svg>
);

export const IconPlay = (p: P) => (
  <Svg {...p}>
    <path d="M6.5 4.25v11.5L16 10 6.5 4.25Z" fill="currentColor" />
  </Svg>
);

export const IconStop = (p: P) => (
  <Svg {...p}>
    <rect x="5" y="5" width="10" height="10" rx="1.5" />
  </Svg>
);
