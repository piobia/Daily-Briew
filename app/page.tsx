import Link from "next/link";
import { BriefNow } from "@/components/BriefNow";
import { HomeActions } from "@/components/HomeActions";
import { getStores } from "@/lib/store";
import { requireFullSession } from "@/lib/page-session";

const SHORTCUT_NOTES: Record<string, string> = {
  "brief-teraz": "Kliknij „Brief teraz” poniżej.",
  mow: "Komendy głosowe („Mów”) zaczną działać w etapie 6.",
};

export default async function Home({ searchParams }: { searchParams: Promise<{ akcja?: string }> }) {
  const s = await requireFullSession();
  const { akcja } = await searchParams;
  const note = akcja ? SHORTCUT_NOTES[akcja] : null;
  const [latest] = await getStores().briefs.list({ limit: 1, now: new Date() });
  return (
    <div className="space-y-6">
      <header className="flex items-baseline justify-between">
        <h1 className="text-3xl font-semibold">Brief</h1>
        <span className="text-sm text-slate-500">{s.record.email}</span>
      </header>
      {note && <p className="rounded-lg bg-indigo-100 p-3 text-indigo-900 dark:bg-indigo-900/40 dark:text-indigo-100">{note}</p>}
      <section className="rounded-2xl border border-slate-200 p-5 dark:border-slate-800">
        <h2 className="font-medium">Najnowszy brief</h2>
        {latest ? (
          <Link href={`/brief/${latest.id}`} className="mt-1 block">
            <span className="text-sm text-slate-500">
              {latest.createdAt.toLocaleString("pl-PL", { timeZone: "Europe/Warsaw", weekday: "long", hour: "2-digit", minute: "2-digit" })}
            </span>
            <span className="block underline">{latest.content?.headline ?? "Otwórz"}</span>
          </Link>
        ) : (
          <p className="mt-1 text-slate-600 dark:text-slate-400">Jeszcze nie ma briefu. Kliknij „Brief teraz”.</p>
        )}
        <div className="mt-4 flex flex-wrap items-start gap-3">
          <BriefNow />
          <Link href="/historia" className="rounded-xl border border-slate-300 px-4 py-2 dark:border-slate-700">Historia</Link>
          <Link href="/harmonogram" className="rounded-xl border border-slate-300 px-4 py-2 dark:border-slate-700">Harmonogram</Link>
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
