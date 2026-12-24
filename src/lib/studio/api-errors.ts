import { NextResponse } from "next/server";
import { formatFriendlyErrorLines, friendlyComfyError } from "./comfy-errors";

/** Błąd ComfyUI (z węzłami, jeśli je podał) jako odpowiedź zrozumiała dla formularza. */
export function comfyErrorResponse(err: unknown): NextResponse {
  const e = err as { nodeErrors?: unknown; comfyError?: unknown };
  const friendly = friendlyComfyError(
    e?.nodeErrors != null || e?.comfyError != null ? { error: e.comfyError, node_errors: e.nodeErrors } : err,
    { engine: "ltx" }
  );
  return NextResponse.json(
    { ok: false, error: formatFriendlyErrorLines(friendly), errorDetail: friendly },
    { status: 502 }
  );
}

export const offlineResponse = () =>
  NextResponse.json({ ok: false, error: "ComfyUI jest offline." }, { status: 503 });
