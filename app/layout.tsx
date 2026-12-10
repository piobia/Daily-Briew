import { AppVersion } from "@/components/AppVersion";
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { AppHeader } from "@/components/AppHeader";
import { Watermark } from "@/components/Logo";
import { SwRegister } from "@/components/SwRegister";
import "./globals.css";

export const metadata: Metadata = {
  title: "DailyBrief",
  applicationName: "DailyBrief",
  description: "Prywatny brief dnia",
  robots: { index: false, follow: false, nocache: true },
  icons: { icon: "/icons/icon-192-v2.png", apple: "/icons/apple-touch-icon-v2.png" },
};

const THEME_SCRIPT = `try{var t=localStorage.getItem("brief.theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export const viewport: Viewport = {
  themeColor: "#312e81",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Odczyt nagłówka wymusza renderowanie dynamiczne, dzięki czemu Next.js dokleja nonce z CSP.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="pl" suppressHydrationWarning>
      <head>
        {/* Wybrany motyw przed pierwszym malowaniem (bez mignięcia). Jedyny skrypt w linii, z nonce z CSP. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="relative isolate min-h-dvh bg-slate-50 text-slate-900 antialiased dark:bg-slate-950 dark:text-slate-100">
        <SwRegister />
        <Watermark />
        {process.env.APP_ENV === "test" && (
          <div role="status" className="sticky top-0 z-50 bg-amber-400 py-1 text-center text-xs font-semibold text-amber-950">
            ŚRODOWISKO TESTOWE: osobne dane, nie produkcja
          </div>
        )}
        <main className="mx-auto max-w-xl px-5 pb-12 pt-5">
          <AppHeader />
          {children}
          <AppVersion />
        </main>
      </body>
    </html>
  );
}
