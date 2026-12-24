import { mediaUrl } from "./media";
import type { Dims } from "./start-image";

export type StartImage = {
  /** Nazwa pliku na laptopie (to ona idzie do generowania). */
  name: string;
  source: { filename: string; subfolder?: string; type?: string } | null;
  dims: Dims | null;
};

export const START_IMAGE_ERROR =
  "To nie wygląda na obraz. Wybierz plik PNG, JPEG, WebP albo zdjęcie z telefonu.";

/** Obraz startowy zapisany w ustawieniach filmu leży już w folderze wejściowym laptopa. */
export function startFromName(name: string | undefined): StartImage | null {
  const filename = name?.trim();
  return filename ? { name: filename, source: { filename, subfolder: "", type: "input" }, dims: null } : null;
}

export function startPreviewUrl(start: StartImage | null): string | null {
  if (!start?.name) return null;
  const source = start.source ?? { filename: start.name };
  return mediaUrl({
    filename: source.filename,
    subfolder: source.subfolder ?? "",
    type: source.type ?? "input",
  });
}

/** Wgrywa znormalizowany plik na laptopa. */
export async function uploadStartImage(file: File, dims: Dims): Promise<StartImage> {
  const body = new FormData();
  body.append("image", file);
  const res = await fetch("/api/upload", { method: "POST", body });
  const data = (await res.json()) as { ok?: boolean; error?: string; startImage?: string; name?: string };
  if (!data.ok || !data.startImage) throw new Error(data.error ?? "Nie udało się wgrać obrazu.");
  return {
    name: data.startImage,
    source: { filename: data.name || data.startImage, subfolder: "", type: "input" },
    dims,
  };
}
