"use client";

import { useIsClient } from "../ui/client";
import { ImageStudio } from "./image-studio";
import { StudioSkeleton } from "./studio-frame";
import { VideoStudio } from "./video-studio";

/**
 * Strony tworzenia rysują się dopiero w przeglądarce: formularz wraca z pamięci
 * przeglądarki, więc serwer nie zna jego treści (i nie ma czego źle zgadnąć).
 */
export function ImageStudioClient(props: React.ComponentProps<typeof ImageStudio>) {
  return useIsClient() ? <ImageStudio {...props} /> : <StudioSkeleton />;
}

export function VideoStudioClient(props: React.ComponentProps<typeof VideoStudio>) {
  return useIsClient() ? <VideoStudio {...props} /> : <StudioSkeleton />;
}
