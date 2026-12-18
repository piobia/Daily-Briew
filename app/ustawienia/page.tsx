import type { Metadata } from "next";
import { PageTitle, SettingsLink } from "@/components/Ui";
import { LogoutButton } from "@/components/SecuritySettings";
import { TestUsers } from "@/components/TestUsers";
import { WipeAll } from "@/components/WipeAll";
import { getConfig } from "@/lib/config";
import { OWNER_ID } from "@/lib/users";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Ustawienia · DailyBrief" };

const i = (d: string) => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

export default async function SettingsPage() {
  const { uid } = await requireFullSession();
  const owner = uid === OWNER_ID;
  const testOwner = getConfig().appEnv === "test" && owner;
  return (
    <div className="space-y-6">
      <PageTitle>Ustawienia</PageTitle>
      <nav aria-label="Ustawienia" className="divide-y divide-slate-200 overflow-hidden rounded-3xl border border-slate-200/80 bg-white/80 shadow-sm backdrop-blur dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900/70">
        <SettingsLink href="/ustawienia/asystent" title="Asystent" text="Model AI asystenta, głos lektora, szybkość mowy" icon={i("M12 2.5a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0v-6a3 3 0 0 0-3-3ZM5 11a7 7 0 0 0 14 0M12 18v3.5")} />
        <SettingsLink href="/ustawienia/brief" title="Brief" text="Godziny briefów, model, długość nagrania, historia" icon={i("M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6ZM14 3v6h6M8 13h8M8 17h5")} />
        <SettingsLink href="/konta" title="Konta" text="Konta Google, kalendarze, VIP i wykluczenia" icon={i("M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm13 10v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75")} />
        <SettingsLink href="/ustawienia/powiadomienia" title="Powiadomienia" text="Powiadomienia na telefon, maile bez odpowiedzi, notatka przed spotkaniem" icon={i("M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0")} />
      </nav>
      <div>
        <h2 className="mb-2 px-1 text-sm font-medium uppercase tracking-wide text-slate-500">Bezpieczeństwo i dane</h2>
        <nav aria-label="Bezpieczeństwo i dane" className="divide-y divide-slate-200 overflow-hidden rounded-3xl border border-slate-200/80 bg-white/80 shadow-sm backdrop-blur dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900/70">
          <SettingsLink href="/bezpieczenstwo" title="Bezpieczeństwo" text="Klucze dostępu i logowanie odciskiem palca lub PIN-em" icon={i("M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z")} />
          <SettingsLink href="/podglad" title="Podgląd danych" text="Co aplikacja czyta z poczty i kalendarza" icon={i("M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Zm11 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z")} />
          <SettingsLink href="/ustawienia/moje-dane" title="Moje dane" text={owner ? "Pobierz wszystkie swoje dane" : "Profil, dzisiejsze limity, pobranie danych, usunięcie konta"} icon={i("M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3")} />
          {owner && <SettingsLink href="/ustawienia/uzytkownicy" title="Użytkownicy" text="Wnioski o konto, konta innych osób, blokowanie" icon={i("M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm10-3v6m3-3h-6")} />}
        </nav>
      </div>
      {testOwner && <TestUsers />}
      <div className="flex justify-center">
        <LogoutButton />
      </div>
      <WipeAll />
      <p className="text-center text-sm">
        <a href="/prywatnosc" className="text-slate-500 underline">Polityka prywatności</a> ·{" "}
        <a href="/regulamin" className="text-slate-500 underline">Regulamin</a>
      </p>
    </div>
  );
}
