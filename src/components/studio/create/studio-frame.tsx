"use client";

import { Modal, SheetHeader } from "../ui/controls";

/**
 * Układ strony tworzenia.
 * Komputer: wąski panel z własnym przewijaniem i przyklejonym przyciskiem, obok duży podgląd.
 * Telefon: podgląd u góry, opis i przycisk przy kciuku, reszta w arkuszu.
 */
export function StudioFrame({
  isDesktop,
  title,
  panel,
  runBar,
  stage,
  mobileDock,
  sheet,
  sheetTitle,
  sheetOpen,
  onSheetClose,
}: {
  isDesktop: boolean;
  /** Nagłówek strony dla czytników ekranu. */
  title: string;
  panel: React.ReactNode;
  runBar: React.ReactNode;
  stage: React.ReactNode;
  mobileDock: React.ReactNode;
  sheet: React.ReactNode;
  sheetTitle: string;
  sheetOpen: boolean;
  onSheetClose: () => void;
}) {
  if (isDesktop) {
    return (
      <div className="grid h-[calc(100dvh-var(--bar-top))] grid-cols-[minmax(20rem,25rem)_minmax(0,1fr)]">
        <h1 className="sr-only">{title}</h1>
        <section aria-label="Ustawienia" className="flex min-h-0 flex-col border-r border-line">
          <div className="thin-scroll flex-1 space-y-5 overflow-y-auto p-4">{panel}</div>
          <div className="border-t border-line p-4">{runBar}</div>
        </section>
        <section aria-label="Podgląd" className="flex min-h-0 min-w-0 flex-col bg-stage">
          {stage}
        </section>
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100dvh-var(--bar-top)-var(--bar-tabs))] flex-col">
      <h1 className="sr-only">{title}</h1>
      <section aria-label="Podgląd" className="thin-scroll min-h-0 flex-1 overflow-y-auto bg-stage">
        {stage}
      </section>
      <section aria-label="Opis i generowanie" className="space-y-2 border-t border-line bg-bg p-3">
        {mobileDock}
        {runBar}
      </section>
      <Modal open={sheetOpen} onClose={onSheetClose} label={sheetTitle}>
        <div className="thin-scroll max-h-[88dvh] overflow-y-auto">
          <SheetHeader title={sheetTitle} onClose={onSheetClose} closeLabel="Gotowe, zamknij" />
          <div className="space-y-5 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">{sheet}</div>
        </div>
      </Modal>
    </div>
  );
}

export function StudioSkeleton() {
  return (
    <div
      className="grid h-[calc(100dvh-var(--bar-top)-var(--bar-tabs))] lg:grid-cols-[minmax(20rem,25rem)_minmax(0,1fr)]"
      aria-busy="true"
    >
      <div className="hidden border-r border-line lg:block" />
      <div className="bg-stage" />
    </div>
  );
}
