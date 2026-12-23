import { NextResponse } from "next/server";
import { requireStudioApiAuth } from "@/lib/studio/api-auth";
import { normalizeComfyMediaRef } from "@/lib/studio/comfy-media";
import { readRecipeFromFile } from "@/lib/studio/recipe";

export const dynamic = "force-dynamic";

/** Prompt i ustawienia zapisane w pliku. recipe = null, gdy plik ich nie ma. */
export async function GET(request: Request) {
  const denied = await requireStudioApiAuth();
  if (denied) return denied;
  const q = new URL(request.url).searchParams;
  const filename = q.get("filename");
  if (!filename) {
    return NextResponse.json({ ok: false, error: "Brak filename" }, { status: 400 });
  }
  try {
    const recipe = await readRecipeFromFile(
      normalizeComfyMediaRef(filename, q.get("subfolder") ?? "", q.get("type") ?? "output")
    );
    return NextResponse.json(
      { ok: true, recipe },
      { headers: { "Cache-Control": "private, max-age=3600" } }
    );
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Nie udało się odczytać pliku" },
      { status: 502 }
    );
  }
}
