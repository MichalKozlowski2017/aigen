import Link from "next/link";
import { GenerateForm } from "@/components/studio/generate-form";
import {
  getDefaultImageModel,
  getStudioPublicConfigAsync,
} from "@/lib/studio/config";
import {
  IMAGE_MODEL_OPTIONS,
  IMAGE_VIDEO_RAM_TIP,
} from "@/lib/studio/image-engines";

export const dynamic = "force-dynamic";

export default async function StudioGeneratePage() {
  const defaultModel = getDefaultImageModel();
  const { comfyUrl } = await getStudioPublicConfigAsync();

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-[0.22em] text-teal-300/70">
          Obraz
        </p>
        <h1
          className="text-3xl font-semibold tracking-tight text-stone-50 sm:text-4xl"
          style={{ fontFamily: "var(--font-studio-display), system-ui" }}
        >
          Generuj
        </h1>
        <p className="max-w-2xl text-stone-400">
          Domyślnie{" "}
          <strong className="font-medium text-stone-300">FLUX 3 Klein</strong>{" "}
          z rozpisywaniem promptu (kilka sekund na obraz). Do wyboru też{" "}
          <strong className="font-medium text-stone-300">MOSS-Image</strong> (z
          negatywem) i{" "}
          <strong className="font-medium text-stone-300">Flux.2 Dev</strong>{" "}
          (wolniejszy, licencja niekomercyjna). Wagi:{" "}
          <Link href="/models" className="text-teal-300/90 hover:underline">
            Modele
          </Link>
          .
        </p>
        <p className="max-w-2xl text-sm text-amber-200/75">
          {IMAGE_VIDEO_RAM_TIP}
        </p>
      </header>
      <GenerateForm
        defaultModel={defaultModel}
        imageModels={IMAGE_MODEL_OPTIONS}
        kind="image"
        comfyUrl={comfyUrl}
      />
    </div>
  );
}
