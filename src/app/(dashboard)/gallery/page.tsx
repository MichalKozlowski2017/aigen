import type { Metadata } from "next";
import { GalleryClient } from "@/components/studio/gallery-client";
import { listGallery } from "@/lib/studio/gallery";
import { listRecentJobs, syncJobsToGallery } from "@/lib/studio/recent-jobs";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Galeria" };

/** Czas serwera poza renderem (reguła react-hooks/purity). */
function serverNow(): number {
  return Date.now();
}

export default async function StudioGalleryPage() {
  // Dołóż wyniki zadań, których przeglądarka nie doczekała (tak samo robi /api/gallery).
  await listRecentJobs()
    .then(syncJobsToGallery)
    .catch(() => undefined);
  const result = await listGallery({ kind: "all", limit: 60 });

  const nowMs = serverNow();

  return (
    <GalleryClient
      initialItems={result.items}
      initialTotal={result.total ?? result.items.length}
      configured={result.configured}
      message={result.configured ? null : "Galeria jest niedostępna: laptop nie odpowiada."}
      nowMs={nowMs}
    />
  );
}
