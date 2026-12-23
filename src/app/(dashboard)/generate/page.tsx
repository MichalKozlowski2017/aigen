import type { Metadata } from "next";
import { ImageStudioClient } from "@/components/studio/create/client-studios";
import { getDefaultImageModel } from "@/lib/studio/config";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Obraz" };

export default function StudioGeneratePage() {
  // Adres laptopa służy tylko do podglądu postępu na żywo; nigdzie go nie pokazujemy.
  return <ImageStudioClient defaultModel={getDefaultImageModel()} />;
}
