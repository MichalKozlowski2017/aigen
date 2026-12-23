import { NextResponse } from "next/server";
import { requireStudioApiAuth } from "@/lib/studio/api-auth";
import { listRecentJobs, syncJobsToGallery } from "@/lib/studio/recent-jobs";

export const dynamic = "force-dynamic";

/** Trwające i ostatnie zadania z przepisami: do powrotu na stronę i historii sesji. */
export async function GET() {
  const denied = await requireStudioApiAuth();
  if (denied) return denied;
  try {
    const jobs = await listRecentJobs();
    await syncJobsToGallery(jobs).catch(() => undefined);
    return NextResponse.json(
      { ok: true, jobs },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Nie udało się pobrać zadań" },
      { status: 502 }
    );
  }
}
