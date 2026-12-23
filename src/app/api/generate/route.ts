import { NextResponse } from "next/server";
import { requireStudioApiAuth } from "@/lib/studio/api-auth";
import { checkComfyHealth, enqueuePrompt } from "@/lib/studio/comfy-client";
import {
  friendlyComfyError,
  formatFriendlyErrorLines,
} from "@/lib/studio/comfy-errors";
import { ensureStartImageInComfyInput } from "@/lib/studio/ensure-start-image";
import { preparePromptForModel } from "@/lib/studio/prompt-boost";
import { resolveImageEngine } from "@/lib/studio/image-engines";
import { buildRecipe } from "@/lib/studio/recipe";
import { generateBodySchema } from "@/lib/studio/schemas";
import { buildWorkflow, planVideo, resolveSeed } from "@/lib/studio/workflow-builder";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: Request) {
  const denied = await requireStudioApiAuth();
  if (denied) return denied;

  const json = await request.json().catch(() => null);
  const parsed = generateBodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Nieprawidłowe dane", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const health = await checkComfyHealth();
  if (!health.online) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "ComfyUI jest offline. Uruchom silnik lokalnie i sprawdź COMFYUI_URL.",
        health,
      },
      { status: 503 }
    );
  }

  // LTX-2.5 robi film także z samego opisu, Wan 2.2 mamy tylko w wersji obraz → wideo.
  if (
    parsed.data.kind === "video" &&
    !parsed.data.startImage?.trim() &&
    planVideo(parsed.data).engine === "wan"
  ) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Wan 2.2 potrzebuje obrazu startowego. Dodaj obraz albo wybierz LTX-2.5, który robi film z samego opisu.",
      },
      { status: 400 }
    );
  }

  try {
    let startImage = parsed.data.startImage?.trim();
    let copiedFromOutput = false;
    let sourceUsed: string | undefined;
    if (parsed.data.kind === "video" && startImage) {
      const ensured = await ensureStartImageInComfyInput(
        startImage,
        parsed.data.startImageSource ?? null
      );
      startImage = ensured.startImage;
      copiedFromOutput = ensured.copiedFromOutput;
      sourceUsed = ensured.sourceUsed;
    }

    const boost = await preparePromptForModel({
      prompt: parsed.data.prompt,
      negativePrompt: parsed.data.negativePrompt,
      kind: parsed.data.kind,
      engine:
        parsed.data.kind === "video"
          ? planVideo(parsed.data).engine
          : resolveImageEngine(parsed.data.model),
      upsample: parsed.data.upsample,
      styles: parsed.data.styles,
    });

    const seed = resolveSeed(parsed.data.seed);
    const bodyForComfy = {
      ...parsed.data,
      seed,
      prompt: boost.modelPrompt,
      negativePrompt: boost.modelNegative,
      startImage,
    };

    const videoPlan =
      parsed.data.kind === "video" ? planVideo(bodyForComfy) : null;

    const { workflow, template, engine, warnings: wfWarnings } =
      await buildWorkflow(bodyForComfy);
    const result = await enqueuePrompt(
      workflow,
      parsed.data.clientId,
      buildRecipe({ ...parsed.data, seed, startImage }, engine)
    );
    const boostWarnings = [
      ...boost.warnings,
      ...(wfWarnings ?? []),
    ];
    return NextResponse.json({
      ok: true,
      promptId: result.promptId,
      number: result.number,
      seed,
      template,
      engine,
      kind: parsed.data.kind,
      nodesTotal: result.nodesTotal,
      nodeErrors: result.nodeErrors,
      startImage,
      copiedFromOutput,
      sourceUsed,
      videoPlan,
      ltxChunkIndex: parsed.data.ltxChunkIndex,
      ltxChunkLength: parsed.data.ltxChunkLength,
      modelPrompt: boost.modelPrompt,
      modelNegative: boost.modelNegative,
      promptBoost: {
        translated: boost.translated,
        negativeTranslated: boost.negativeTranslated,
        boosted: boost.boosted,
        detectedPolish: boost.detectedPolish,
        provider: boost.provider,
        warnings: boostWarnings,
      },
    });
  } catch (err) {
    const e = err as Error & {
      friendly?: ReturnType<typeof friendlyComfyError>;
      nodeErrors?: unknown;
      comfyError?: unknown;
    };
    const engineHint =
      parsed.success && parsed.data.kind === "video"
        ? (parsed.data.videoEngine ?? "wan")
        : undefined;
    const rawForMap =
      e.nodeErrors != null || e.comfyError != null
        ? { error: e.comfyError, node_errors: e.nodeErrors }
        : err;
    const friendly = friendlyComfyError(
      rawForMap,
      engineHint ? { engine: engineHint } : undefined
    );
    const nodeErrors = friendly.nodeErrors ?? e.nodeErrors ?? null;
    const comfyError = friendly.comfyError ?? e.comfyError ?? null;
    return NextResponse.json(
      {
        ok: false,
        error: formatFriendlyErrorLines(friendly),
        errorDetail: {
          ...friendly,
          nodeErrors,
          comfyError,
        },
        nodeErrors,
        comfyError,
      },
      { status: 502 }
    );
  }
}
