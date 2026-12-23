import type { Metadata } from "next";

export const metadata: Metadata = { title: "Logowanie" };

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 py-10">
      {children}
    </main>
  );
}
