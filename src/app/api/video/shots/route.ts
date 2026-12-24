import { NextResponse } from "next/server";
import { requireStudioApiAuth } from "@/lib/studio/api-auth";
import { comfyErrorResponse, offlineResponse } from "@/lib/studio/api-errors";
import { checkComfyHealth } from "@/lib/studio/comfy-client";
import { shotsBodySchema } from "@/lib/studio/schemas";
import { enqueueShots } from "@/lib/studio/shot-film-server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Zleca ujęcia filmu. Gdy kolejka przyjmie tylko część, zwraca ją razem z błędem. */
export async function POST(request: Request) {
  const denied = await requireStudioApiAuth();
  if (denied) return denied;

  const parsed = shotsBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Nieprawidłowe dane", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  if (!(await checkComfyHealth()).online) return offlineResponse();

  try {
    const { takes, warnings, error } = await enqueueShots(parsed.data);
    if (takes.length === 0) return comfyErrorResponse(error);
    return NextResponse.json({
      ok: true,
      takes,
      warnings: error
        ? [...warnings, `Laptop przyjął ${takes.length} z ${parsed.data.shots.length * parsed.data.versions} zadań.`]
        : warnings,
    });
  } catch (err) {
    return comfyErrorResponse(err);
  }
}
