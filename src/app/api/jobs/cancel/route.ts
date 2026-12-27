import { NextResponse } from "next/server";
import { requireStudioApiAuth } from "@/lib/studio/api-auth";
import { cancelJobs } from "@/lib/studio/comfy-client";
import { cancelBodySchema } from "@/lib/studio/schemas";

export const dynamic = "force-dynamic";

/** Anuluje wiele zadań naraz: przy długim filmie po jednym trwałoby to minuty. */
export async function POST(request: Request) {
  const denied = await requireStudioApiAuth();
  if (denied) return denied;
  const parsed = cancelBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Nieprawidłowe dane" }, { status: 400 });
  try {
    await cancelJobs(parsed.data.ids);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Nie udało się anulować" },
      { status: 502 }
    );
  }
}
