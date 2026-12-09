import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { SwRegister } from "@/components/SwRegister";
import "./globals.css";

export const metadata: Metadata = {
  title: "Brief",
  description: "Prywatny brief dnia",
  robots: { index: false, follow: false, nocache: true },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/icon-192.png" },
};

export const viewport: Viewport = {
  themeColor: "#312e81",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Odczyt nagłówka wymusza renderowanie dynamiczne, dzięki czemu Next.js dokleja nonce z CSP.
  await headers();
  return (
    <html lang="pl">
      <body className="min-h-dvh bg-slate-50 text-slate-900 antialiased dark:bg-slate-950 dark:text-slate-100">
        <SwRegister />
        <main className="mx-auto max-w-xl px-5 py-8">{children}</main>
      </body>
    </html>
  );
}
