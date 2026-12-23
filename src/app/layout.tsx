import type { Metadata, Viewport } from "next";
import { studioDisplay, studioMono, studioSans } from "@/components/studio/studio-fonts";
import { ThemeScript } from "@/components/studio/theme-script";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "AIGen",
    template: "%s · AIGen",
  },
  description: "Prywatna pracownia obrazów i filmów",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f1f4f3" },
    { media: "(prefers-color-scheme: dark)", color: "#08110f" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // data-theme ustawia tylko ThemeScript: React nie zna tego atrybutu,
  // więc nie nadpisze wyboru użytkownika przy ponownym rysowaniu strony.
  return (
    <html
      lang="pl"
      className={`${studioDisplay.variable} ${studioSans.variable} ${studioMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full bg-bg text-ink">
        <ThemeScript />
        {children}
      </body>
    </html>
  );
}
