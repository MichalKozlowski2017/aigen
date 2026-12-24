"use client";

import { useState } from "react";
import { readJson, useIsClient, writeJson } from "../ui/client";
import { Segmented } from "../ui/controls";
import { clearHandoff, peekHandoff } from "./handoff";
import { ImageStudio } from "./image-studio";
import { projectFromRecipe, projectFromScript, replaceProject } from "./shot-project";
import { ShotStudio } from "./shot-studio";
import { StudioSkeleton } from "./studio-frame";
import { VideoStudio } from "./video-studio";

/**
 * Strony tworzenia rysują się dopiero w przeglądarce: formularz wraca z pamięci
 * przeglądarki, więc serwer nie zna jego treści (i nie ma czego źle zgadnąć).
 */
export function ImageStudioClient(props: React.ComponentProps<typeof ImageStudio>) {
  return useIsClient() ? <ImageStudio {...props} /> : <StudioSkeleton />;
}

export function VideoStudioClient() {
  return useIsClient() ? <VideoStudios /> : <StudioSkeleton />;
}

type Mode = "single" | "shots";
const MODE_KEY = "aigen.video.mode";

function initialMode(): Mode {
  const film = peekHandoff("recipe", "video")?.recipe;
  if (film?.film) {
    replaceProject(projectFromRecipe(film));
    clearHandoff();
    writeJson(MODE_KEY, "shots");
    return "shots";
  }
  // Obraz albo ustawienia przysłane z innej strony dotyczą jednego filmu.
  if (film || peekHandoff("start")) return "single";
  return readJson<Mode>(MODE_KEY) === "shots" ? "shots" : "single";
}

function VideoStudios() {
  const [mode, setMode] = useState<Mode>(initialMode);
  const change = (next: Mode) => {
    writeJson(MODE_KEY, next);
    setMode(next);
  };
  const modeSwitch = (
    <Segmented
      label="Rodzaj filmu"
      value={mode}
      onChange={change}
      options={[
        { id: "single", label: "Jeden film" },
        { id: "shots", label: "Z ujęć" },
      ]}
    />
  );
  return mode === "shots" ? (
    <ShotStudio modeSwitch={modeSwitch} />
  ) : (
    <VideoStudio
      modeSwitch={modeSwitch}
      onSplit={(script) => {
        replaceProject(projectFromScript(script));
        change("shots");
      }}
      onFilm={(recipe) => {
        replaceProject(projectFromRecipe(recipe));
        change("shots");
      }}
    />
  );
}
