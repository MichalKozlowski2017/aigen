"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";

export function LoginForm() {
  const router = useRouter();
  const search = useSearchParams();
  const next = search.get("next") || "/";
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password }),
        });
        const data = await res.json();
        if (!data.ok) {
          setError(data.error ?? "To hasło nie pasuje. Spróbuj jeszcze raz.");
          return;
        }
        const safe = next.startsWith("/") && !next.startsWith("/login") ? next : "/";
        router.replace(safe);
        router.refresh();
      } catch {
        setError("Brak połączenia. Sprawdź internet i spróbuj ponownie.");
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <label htmlFor="haslo" className="label mb-1.5">
          Hasło
        </label>
        <input
          id="haslo"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          autoFocus
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "haslo-blad" : undefined}
          className="field min-h-12"
        />
        {error ? (
          <p id="haslo-blad" role="alert" className="mt-1.5 text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
      <button type="submit" disabled={pending} className="btn btn-primary min-h-12 w-full text-base">
        {pending ? "Sprawdzam…" : "Wejdź"}
      </button>
    </form>
  );
}
