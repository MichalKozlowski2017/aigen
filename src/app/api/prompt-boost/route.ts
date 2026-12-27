import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStudioApiAuth } from "@/lib/studio/api-auth";
import { PROMPT_MAX } from "@/lib/studio/defaults";
import { preparePromptForModel } from "@/lib/studio/prompt-boost";
import { PROMPT_STYLE_IDS } from "@/lib/studio/prompt-styles";

export const dynamic = "force-dynamic";

/** Długi opis tłumaczy Bielik na Legionie, a to może potrwać. */
export const maxDuration = 300;

const bodySchema = z.object({
  prompt: z.string().max(PROMPT_MAX).default(""),
  negativePrompt: z.string().max(4000).optional().default(""),
  kind: z.enum(["image", "video"]).optional().default("image"),
  /** flux3 | moss | flux2 | ltx | wan */
  engine: z.string().max(40).optional(),
  upsample: z.boolean().optional(),
  styles: z.array(z.enum(PROMPT_STYLE_IDS)).optional(),
});

/** Podgląd / przygotowanie promptu PL→EN bez kolejkowania Comfy. */
export async function POST(request: Request) {
  const denied = await requireStudioApiAuth();
  if (denied) return denied;

  const json = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Nieprawidłowe dane", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  if (!parsed.data.prompt.trim()) {
    return NextResponse.json({
      ok: true,
      modelPrompt: "",
      modelNegative: parsed.data.negativePrompt,
      translated: false,
      negativeTranslated: false,
      boosted: false,
      detectedPolish: false,
      provider: "none",
      warnings: [] as string[],
    });
  }

  const result = await preparePromptForModel({
    prompt: parsed.data.prompt,
    negativePrompt: parsed.data.negativePrompt,
    kind: parsed.data.kind,
    engine: parsed.data.engine,
    upsample: parsed.data.upsample,
    styles: parsed.data.styles,
  });

  return NextResponse.json({ ok: true, ...result });
}
