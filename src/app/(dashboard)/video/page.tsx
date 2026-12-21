import { GenerateForm } from "@/components/studio/generate-form";
import { getStudioPublicConfigAsync } from "@/lib/studio/config";
import { listInstalledDiffusionModels } from "@/lib/studio/models";
import {
  H3_LITE_UI_LIMITS,
  LTX25_MODEL_FILES,
  LTX_UI_LIMITS,
  WAN_UI_LIMITS,
} from "@/lib/studio/workflow-builder";
import { WAN22_I2V_HIGH_NOISE_FP8 } from "@/lib/studio/wan22";

export const dynamic = "force-dynamic";

export default async function StudioVideoPage() {
  const diffusionModels = await listInstalledDiffusionModels();
  const { comfyUrl, minimaxApiKeyConfigured } =
    await getStudioPublicConfigAsync();
  const comfyListed = diffusionModels.length > 0;
  const has = (file: string) =>
    diffusionModels.some((n) => n.toLowerCase().endsWith(file.toLowerCase()));
  const hasLtx = has(LTX25_MODEL_FILES.transformer);
  const hasWan = has(WAN22_I2V_HIGH_NOISE_FP8);

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-[0.22em] text-amber-200/70">
          Wideo
        </p>
        <h1
          className="text-3xl font-semibold tracking-tight text-stone-50 sm:text-4xl"
          style={{ fontFamily: "var(--font-studio-display), system-ui" }}
        >
          Obraz → wideo (LTX-2.5 / Wan 2.2 / MiniMax)
        </h1>
        <p className="max-w-2xl text-stone-400">
          Domyślnie{" "}
          <strong className="font-medium text-stone-300">LTX-2.5</strong>: wideo
          z dźwiękiem, 24 fps, 1–10 s w jednym przejściu (5 s w 1152×768 to około
          minuty).{" "}
          <strong className="font-medium text-stone-300">Wan 2.2</strong> (MoE +
          lightx2v 4 kroki) robi wideo bez dźwięku, dłuższe sklejane z odcinków po
          81 klatek, z opcjonalnym upscale ×2 i RIFE do 24 fps. Orientacja:{" "}
          <strong className="font-medium text-stone-300">Auto / Pion / Poziom</strong>.{" "}
          <strong className="font-medium text-stone-300">MiniMax</strong> to
          chmurowe H3, H3-Highspeed, H3-Lite i H3-Max (pay-as-you-go); ComfyUI
          nie jest wtedy potrzebne.
          {comfyListed && !hasLtx ? (
            <span className="text-amber-200/80">
              {" "}
              Brak wag LTX-2.5 w <code className="text-amber-100/90">diffusion_models</code>{" "}
              — zobacz zakładkę Modele.
            </span>
          ) : null}
          {comfyListed && !hasWan ? (
            <span className="text-amber-200/80">
              {" "}
              Brak wag Wan 2.2 — zobacz zakładkę Modele.
            </span>
          ) : null}
        </p>
      </header>
      <GenerateForm
        defaultModel=""
        kind="video"
        videoLimitsNote={`LTX-2.5 ${LTX_UI_LIMITS.minDurationSec}–${LTX_UI_LIMITS.maxDurationSec} s @ 24 fps, do ${LTX_UI_LIMITS.maxWidth} px, z dźwiękiem · Wan 2.2 do ${WAN_UI_LIMITS.maxDurationSec} s / ${WAN_UI_LIMITS.maxWidth}×${WAN_UI_LIMITS.maxHeight} @ 16|24 fps (odcinki ${WAN_UI_LIMITS.maxLength} klatek) · MiniMax ${H3_LITE_UI_LIMITS.minDurationSec}–${H3_LITE_UI_LIMITS.maxDurationSec}s (H3-Max od 5 s) · 480P / 768P / 2K`}
        comfyUrl={comfyUrl}
        minimaxConfigured={minimaxApiKeyConfigured}
      />
    </div>
  );
}
