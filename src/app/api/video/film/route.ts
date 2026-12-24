import { NextResponse } from "next/server";
import { requireStudioApiAuth } from "@/lib/studio/api-auth";
import { comfyErrorResponse, offlineResponse } from "@/lib/studio/api-errors";
import { checkComfyHealth } from "@/lib/studio/comfy-client";
import { filmBodySchema } from "@/lib/studio/schemas";
import { startShotFilm } from "@/lib/studio/shot-film-server";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Skleja wybrane ujęcia i podkłada muzykę. Postęp: GET /api/video/pipeline/[id]. */
export async function POST(request: Request) {
  const denied = await requireStudioApiAuth();
  if (denied) return denied;

  const parsed = filmBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Nieprawidłowe dane", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  if (!(await checkComfyHealth()).online) return offlineResponse();

  try {
    return NextResponse.json({ ok: true, pipelineId: (await startShotFilm(parsed.data)).id });
  } catch (err) {
    return comfyErrorResponse(err);
  }
}
