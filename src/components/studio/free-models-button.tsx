"use client";

import { useState, useTransition } from "react";

/** Ręczne zwolnienie pamięci laptopa. Spokojny przycisk: panel zwykle robi to sam. */
export function FreeModelsButton() {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  function onClick() {
    setMessage(null);
    setFailed(false);
    startTransition(async () => {
      try {
        const res = await fetch("/api/comfy/free", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ unload_models: true, free_memory: true }),
        });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean };
        if (!res.ok || !data.ok) {
          setFailed(true);
          setMessage("Nie udało się zwolnić pamięci. Sprawdź, czy laptop odpowiada.");
          return;
        }
        setMessage("Pamięć zwolniona. Pierwsze generowanie potrwa chwilę dłużej.");
      } catch {
        setFailed(true);
        setMessage("Brak połączenia. Spróbuj ponownie.");
      }
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" onClick={onClick} disabled={pending} className="btn">
        {pending ? "Zwalniam…" : "Zwolnij modele z pamięci"}
      </button>
      {message ? (
        <p role="status" className={`text-sm ${failed ? "text-danger" : "text-ink-2"}`}>
          {message}
        </p>
      ) : null}
    </div>
  );
}
