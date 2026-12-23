import { Suspense } from "react";
import { LoginForm } from "@/components/studio/login-form";

export default function StudioLoginPage() {
  return (
    <div className="w-full max-w-sm space-y-6">
      <header className="space-y-1 text-center">
        <h1 className="font-display text-4xl font-bold tracking-tight">AIGen</h1>
        <p className="text-sm text-ink-2">Podaj hasło, żeby wejść do pracowni.</p>
      </header>
      <Suspense fallback={<p className="text-center text-sm text-ink-2">Wczytuję…</p>}>
        <LoginForm />
      </Suspense>
    </div>
  );
}
