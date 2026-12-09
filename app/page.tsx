import Link from "next/link";
import { HomeActions } from "@/components/HomeActions";
import { requireFullSession } from "@/lib/page-session";

const SHORTCUT_NOTES: Record<string, string> = {
  "brief-teraz": "„Brief teraz” zacznie działać w etapie 3.",
  mow: "Komendy głosowe („Mów”) zaczną działać w etapie 6.",
};

export default async function Home({ searchParams }: { searchParams: Promise<{ akcja?: string }> }) {
  const s = await requireFullSession();
  const { akcja } = await searchParams;
  const note = akcja ? SHORTCUT_NOTES[akcja] : null;
  return (
    <div className="space-y-6">
      <header className="flex items-baseline justify-between">
        <h1 className="text-3xl font-semibold">Brief</h1>
        <span className="text-sm text-slate-500">{s.record.email}</span>
      </header>
      {note && <p className="rounded-lg bg-indigo-100 p-3 text-indigo-900 dark:bg-indigo-900/40 dark:text-indigo-100">{note}</p>}
      <section className="rounded-2xl border border-slate-200 p-5 dark:border-slate-800">
        <h2 className="font-medium">Najnowszy brief</h2>
        <p className="mt-1 text-slate-600 dark:text-slate-400">Pierwszy brief pojawi się po etapie 3. Na razie działa logowanie i wdrożenie.</p>
        <div className="mt-4 flex gap-3">
          <button disabled className="rounded-xl bg-indigo-700 px-4 py-2 text-white opacity-50">Brief teraz</button>
          <button disabled className="rounded-xl border border-slate-300 px-4 py-2 opacity-50 dark:border-slate-700">Mów</button>
        </div>
      </section>
      <section className="rounded-2xl border border-slate-200 p-5 dark:border-slate-800">
        <h2 className="font-medium">Dane</h2>
        <p className="mt-1 text-slate-600 dark:text-slate-400">Podłącz konta Google i sprawdź, co aplikacja z nich czyta.</p>
        <div className="mt-4 flex gap-3">
          <Link href="/konta" className="rounded-xl border border-slate-300 px-4 py-2 dark:border-slate-700">Konta i filtry</Link>
          <Link href="/podglad" className="rounded-xl border border-slate-300 px-4 py-2 dark:border-slate-700">Podgląd danych</Link>
        </div>
      </section>
      <HomeActions />
    </div>
  );
}
