import type { Metadata } from "next";
import { ImageStudioClient } from "@/components/studio/create/client-studios";
import { getDefaultImageModel, getStudioPublicConfigAsync } from "@/lib/studio/config";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Obraz" };

export default async function StudioGeneratePage() {
  // Adres laptopa służy tylko do podglądu postępu na żywo; nigdzie go nie pokazujemy.
  const { comfyUrl } = await getStudioPublicConfigAsync();
  return <ImageStudioClient defaultModel={getDefaultImageModel()} comfyUrl={comfyUrl} />;
}
