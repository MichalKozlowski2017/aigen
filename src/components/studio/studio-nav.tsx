"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconFilm, IconGrid, IconImage, IconMore } from "./ui/icons";

const LINKS = [
  { href: "/generate", label: "Obraz", Icon: IconImage },
  { href: "/video", label: "Wideo", Icon: IconFilm },
  { href: "/gallery", label: "Galeria", Icon: IconGrid },
  { href: "/settings", label: "Ustawienia", mobileLabel: "Więcej", Icon: IconMore },
] as const;

function isActive(pathname: string, href: string): boolean {
  if (href === "/generate" && pathname === "/") return true;
  if (href === "/settings" && pathname.startsWith("/models")) return true;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function DesktopNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Główna" className="ml-3 hidden h-full items-stretch gap-1 lg:flex">
      {LINKS.map((link) => {
        const active = isActive(pathname, link.href);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={active ? "page" : undefined}
            className={[
              "relative flex items-center rounded-md px-3 text-sm transition-colors",
              active
                ? "font-semibold text-ink after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-ink"
                : "font-medium text-ink-2 hover:text-ink",
            ].join(" ")}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function MobileTabs() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Główna"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-veil pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
    >
      <ul className="grid h-14 grid-cols-4">
        {LINKS.map((link) => {
          const active = isActive(pathname, link.href);
          return (
            <li key={link.href} className="flex">
              <Link
                href={link.href}
                aria-current={active ? "page" : undefined}
                className={[
                  "relative flex flex-1 flex-col items-center justify-center gap-0.5 text-xs transition-colors",
                  active
                    ? "font-semibold text-ink before:absolute before:top-0 before:h-0.5 before:w-8 before:rounded-full before:bg-ink"
                    : "font-medium text-ink-2",
                ].join(" ")}
              >
                <link.Icon />
                {"mobileLabel" in link ? link.mobileLabel : link.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
