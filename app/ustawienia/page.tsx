import type { Metadata } from "next";
import { PageTitle, SettingsLink } from "@/components/Ui";
import { WipeAll } from "@/components/WipeAll";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Ustawienia · DailyBrief" };

const i = (d: string) => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

export default async function SettingsPage() {
  await requireFullSession();
  return (
    <div className="space-y-6">
      <PageTitle>Ustawienia</PageTitle>
      <nav className="divide-y divide-slate-200 overflow-hidden rounded-3xl border border-slate-200/80 bg-white/80 shadow-sm backdrop-blur dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900/70">
        <SettingsLink href="/konta" title="Konta i filtry" text="Konta Google, kalendarze, VIP i wykluczenia" icon={i("M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm13 10v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75")} />
        <SettingsLink href="/bezpieczenstwo" title="Bezpieczeństwo" text="Passkeye i logowanie odciskiem palca" icon={i("M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z")} />
        <SettingsLink href="/podglad" title="Podgląd danych" text="Co aplikacja czyta z poczty i kalendarza" icon={i("M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Zm11 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z")} />
        <SettingsLink href="/harmonogram" title="Harmonogram i powiadomienia" text="Godziny briefów i powiadomienia na telefon" icon={i("M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-16v6l4 2")} />
      </nav>
      <WipeAll />
      <p className="text-center text-sm">
        <a href="/prywatnosc" className="text-slate-500 underline">Polityka prywatności</a>
      </p>
    </div>
  );
}
