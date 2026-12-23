import Link from "next/link";
import { LaptopStatus } from "./laptop-status";
import { DesktopNav, MobileTabs } from "./studio-nav";
import { ThemeToggle } from "./theme-toggle";

export function StudioChrome({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#tresc"
        className="btn btn-primary fixed left-2 top-2 z-[60] -translate-y-20 focus-visible:translate-y-0"
      >
        Przejdź do treści
      </a>
      <header className="sticky top-0 z-40 h-12 border-b border-line bg-veil backdrop-blur-md">
        <div className="flex h-full items-center gap-2 px-3 sm:px-4">
          <Link
            href="/generate"
            className="-ml-1 flex h-11 items-center rounded-md px-1 font-display text-xl font-bold tracking-tight"
            aria-label="AIGen: nowy obraz"
          >
            AIGen
          </Link>
          <DesktopNav />
          <div className="ml-auto flex items-center">
            <LaptopStatus />
            <div className="hidden lg:block">
              <ThemeToggle variant="icon" />
            </div>
          </div>
        </div>
      </header>
      <main id="tresc" tabIndex={-1} className="flex flex-1 flex-col pb-[var(--bar-tabs)] outline-none">
        {children}
      </main>
      <MobileTabs />
    </div>
  );
}
