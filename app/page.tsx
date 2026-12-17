import { BriefHistory } from "@/components/BriefHistory";
import { BriefNow } from "@/components/BriefNow";
import Link from "next/link";
import { CalendarTab } from "@/components/CalendarTab";
import { CommandBar } from "@/components/CommandBar";
import { DataPreview } from "@/components/DataPreview";
import { MeetingPlanner } from "@/components/MeetingPlanner";
import { MeetingsCard } from "@/components/MeetingsCard";
import { NotesTab } from "@/components/NotesTab";
import { ReviewButton } from "@/components/ReviewButton";
import { card } from "@/components/Ui";
import { requireFullSession } from "@/lib/page-session";

const SHORTCUT_NOTES: Record<string, string> = {
  "brief-teraz": "Kliknij „Brief teraz” poniżej.",
};

function greeting(now: Date): string {
  const h = Number(new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", hour: "numeric", hourCycle: "h23" }).format(now));
  return h < 5 ? "Dobranoc" : h < 12 ? "Dzień dobry" : h < 18 ? "Miłego popołudnia" : "Dobry wieczór";
}

/**
 * Ekran główny: dwa widoki przełączane paskiem na dole.
 * „Mój dzień” (domyślny): asystent, dzisiejszy kalendarz, karta „Spotkania” (Umów spotkanie, Organizuję, Zaproszenia), notatki.
 * ?spotkania=organizuje|zaproszenia (z powiadomień) otwiera kartę na tej zakładce.
 * „Brief i maile” (?widok=maile): asystent, brief, maile czekające na odpowiedź i lista maili.
 * ?widok=spotkanie to prośby o termin („Zapytaj o termin” w oknie nowego spotkania, link z powiadomień).
 * Stare adresy ?widok=kalendarz i ?widok=notatki prowadzą do „Mój dzień”.
 */
export default async function Home({ searchParams }: { searchParams: Promise<{ akcja?: string; widok?: string; przypomnij?: string; spotkania?: string }> }) {
  await requireFullSession();
  const { akcja, widok, przypomnij, spotkania } = await searchParams;
  const mails = widok === "maile" || akcja === "brief-teraz";
  const meeting = widok === "spotkanie";
  const note = akcja ? SHORTCUT_NOTES[akcja] : null;
  const now = new Date();
  const today = now.toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw", weekday: "long", day: "numeric", month: "long" });
  return (
    <div className="space-y-4 pb-24">
      <p className="text-sm text-slate-500">
        {today.charAt(0).toUpperCase() + today.slice(1)} · <span className="font-medium text-slate-800 dark:text-slate-200">{greeting(now)}</span>
      </p>
      {note && <p className="rounded-xl bg-indigo-100 p-3 text-indigo-900 dark:bg-indigo-900/40 dark:text-indigo-100">{note}</p>}

      <CommandBar autoFocus={akcja === "mow"} />

      {meeting ? (
        <>
          <Link href="/" className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-sm font-medium text-indigo-700 dark:text-indigo-300">
            ‹ Mój dzień
          </Link>
          <MeetingPlanner remindId={przypomnij && /^[a-f0-9]{64}$/.test(przypomnij) ? przypomnij : null} />
        </>
      ) : mails ? (
        <>
          <section className={card}>
            <h2 className="text-lg font-medium">Brief</h2>
            <div className="mt-3">
              <BriefNow />
            </div>
            <div className="mt-4">
              <BriefHistory limit={3} />
            </div>
          </section>
          <Link href="/czeka" className={`${card} flex items-center justify-between transition hover:bg-slate-50 dark:hover:bg-slate-800/60`}>
            <span>
              <span className="block font-medium">Czekają na odpowiedź</span>
              <span className="block text-sm text-slate-500">Ważne maile bez Twojej odpowiedzi od kilku dni</span>
            </span>
            <span aria-hidden className="text-slate-400">
              ›
            </span>
          </Link>
          <ReviewButton />
          <section className={card}>
            <DataPreview mailsOnly />
          </section>
        </>
      ) : (
        <>
          <CalendarTab />
          <MeetingsCard initialTab={spotkania === "zaproszenia" ? "inv" : "org"} />
          <NotesTab />
        </>
      )}

      <nav
        aria-label="Widok"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200/80 bg-white/90 pb-[env(safe-area-inset-bottom)] backdrop-blur dark:border-slate-800 dark:bg-slate-950/90"
      >
        <div className="mx-auto grid max-w-xl grid-cols-2 px-5">
          <Tab href="/" active={!mails} label="Mój dzień" icon="M3 9h18M8 3v4M16 3v4M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" />
          <Tab href="/?widok=maile" active={mails} label="Brief i maile" icon="M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm-2 2 9 6 9-6" />
        </div>
      </nav>
    </div>
  );
}

function Tab({ href, active, label, icon }: { href: string; active: boolean; label: string; icon: string }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`flex flex-col items-center gap-1 py-2.5 text-[13px] font-medium transition ${active ? "text-indigo-700 dark:text-indigo-300" : "text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"}`}
    >
      <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={icon} />
      </svg>
      {label}
    </Link>
  );
}
