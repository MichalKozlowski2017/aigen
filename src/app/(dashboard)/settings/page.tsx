import type { Metadata } from "next";
import { FreeModelsButton } from "@/components/studio/free-models-button";
import { ModelsClient } from "@/components/studio/models-client";
import { ThemeToggle } from "@/components/studio/theme-toggle";
import { checkComfyHealth } from "@/lib/studio/comfy-client";
import { getStudioPublicConfigAsync } from "@/lib/studio/config";
import { listModelsLibrary } from "@/lib/studio/models";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Ustawienia" };

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={`${id}-h`} id={id} className="scroll-mt-16 space-y-3">
      <h2 id={`${id}-h`} className="text-base font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default async function StudioSettingsPage() {
  const [config, health, library] = await Promise.all([
    getStudioPublicConfigAsync(),
    checkComfyHealth(),
    listModelsLibrary(),
  ]);

  return (
    <div className="mx-auto w-full max-w-2xl space-y-10 px-4 py-8 sm:px-6">
      <h1 className="font-display text-3xl font-bold tracking-tight">Ustawienia</h1>

      <Section id="wyglad" title="Wygląd">
        <ThemeToggle variant="segmented" />
      </Section>

      <Section id="laptop" title="Laptop">
        <p className="flex items-center gap-2.5 text-sm">
          <span
            aria-hidden
            className={`h-2.5 w-2.5 rounded-full ${health.online ? "bg-ok" : "bg-danger"}`}
          />
          {health.online ? (
            <>
              Gotowy
              {health.latencyMs != null ? (
                <span className="tnum text-ink-2">· odpowiada w {health.latencyMs} ms</span>
              ) : null}
            </>
          ) : (
            <span className="text-danger">Nie odpowiada</span>
          )}
        </p>
        {!health.online ? (
          <p className="text-sm text-ink-2">
            Sprawdź, czy laptop jest włączony, nie śpi i ma internet. Panel spróbuje ponownie przy
            następnym wejściu.
          </p>
        ) : null}
        <p className="max-w-prose text-sm text-ink-2">
          Modele obrazu i wideo nie mieszczą się w pamięci naraz. Panel sam je wymienia, gdy
          przechodzisz między obrazem a filmem. Ręcznie warto to zrobić tylko wtedy, gdy laptop
          ma być wolny do czegoś innego.
        </p>
        <FreeModelsButton />
      </Section>

      <Section id="modele" title="Modele">
        <ModelsClient
          initialItems={library.items}
          configured={library.configured}
          downloadsEnabled={library.downloadsEnabled}
        />
      </Section>

      <Section id="dostep" title="Dostęp">
        <dl className="divide-y divide-line rounded-lg border border-line bg-surface text-sm">
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-4 py-3">
            <dt className="text-ink-2">Hasło do panelu</dt>
            <dd>{config.passwordRequired ? "włączone" : "wyłączone (każdy z adresem wejdzie)"}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-4 py-3">
            <dt className="text-ink-2">Połączenie z laptopem</dt>
            <dd>{config.comfyRemote ? "przez internet (adres ukryty)" : "w sieci domowej"}</dd>
          </div>
        </dl>
      </Section>
    </div>
  );
}
