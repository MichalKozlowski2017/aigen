import type { Metadata } from "next";
import { VideoStudioClient } from "@/components/studio/create/client-studios";
import { getStudioPublicConfigAsync } from "@/lib/studio/config";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Wideo" };

export default async function StudioVideoPage() {
  const { comfyUrl } = await getStudioPublicConfigAsync();
  return <VideoStudioClient comfyUrl={comfyUrl} />;
}
