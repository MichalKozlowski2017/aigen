import type { Metadata } from "next";
import { VideoStudioClient } from "@/components/studio/create/client-studios";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Wideo" };

export default function StudioVideoPage() {
  return <VideoStudioClient />;
}
