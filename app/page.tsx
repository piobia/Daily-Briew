import { BriefHistory } from "@/components/BriefHistory";
import { BriefNow } from "@/components/BriefNow";
import Link from "next/link";
import { CalendarTab } from "@/components/CalendarTab";
import { CommandBar } from "@/components/CommandBar";
import { DataPreview } from "@/components/DataPreview";
import { MeetingPlanner } from "@/components/MeetingPlanner";
import { NotesTab } from "@/components/NotesTab";
import { LogoutButton } from "@/components/SecuritySettings";
import { card } from "@/components/Ui";
import { VoiceSettings } from "@/components/VoiceSettings";
import { requireFullSession } from "@/lib/page-session";

const SHORTCUT_NOTES: Record<string, string> = {
  "brief-teraz": "Kliknij „Brief teraz” poniżej.",
};

function greeting(now: Date): string {
  const h = Number(new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", hour: "numeric", hourCycle: "h23" }).format(now));
  return h < 5 ? "Dobranoc" : h < 12 ? "Dzień dobry" : h < 18 ? "Miłego popołudnia" : "Dobry wieczór";
}

export default async function Home({ searchParams }: { searchParams: Promise<{ akcja?: string; widok?: string; przypomnij?: string }> }) {
  await requireFullSession();
  const { akcja, widok, przypomnij } = await searchParams;
  const mails = widok === "maile";
  const calendar = widok === "kalendarz";
  const meeting = widok === "spotkanie";
  const notes = widok === "notatki";
  const note = akcja ? SHORTCUT_NOTES[akcja] : null;
  const now = new Date();
  const today = now.toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw", weekday: "long", day: "numeric", month: "long" });
  return (
    <div className="space-y-5">
      <div className="text-center">
        <p className="text-sm uppercase tracking-wide text-slate-500">{today}</p>
        <p className="mt-1 text-xl font-medium">{greeting(now)}</p>
      </div>
      {note && <p className="rounded-xl bg-indigo-100 p-3 text-indigo-900 dark:bg-indigo-900/40 dark:text-indigo-100">{note}</p>}

      <nav className="grid grid-cols-5 gap-0.5 rounded-full border border-slate-200/80 bg-white/70 p-1 text-[13px] font-medium sm:text-sm shadow-sm dark:border-slate-800 dark:bg-slate-900/70" aria-label="Widok">
        <Tab href="/" active={!mails && !calendar && !meeting && !notes}>
          Brief
        </Tab>
        <Tab href="/?widok=maile" active={mails}>
          Maile
        </Tab>
        <Tab href="/?widok=kalendarz" active={calendar}>
          Kalendarz
        </Tab>
        <Tab href="/?widok=notatki" active={notes}>
          Notatki
        </Tab>
        <Tab href="/?widok=spotkanie" active={meeting}>
          Spotkanie
        </Tab>
      </nav>

      <Link
        href="/jazda"
        className="flex items-center justify-between rounded-3xl bg-gradient-to-br from-indigo-500 to-indigo-700 px-5 py-4 text-white shadow-lg shadow-indigo-600/20 transition active:scale-[0.99]"
      >
        <span>
          <span className="block text-lg font-semibold">Tryb jazdy</span>
          <span className="block text-sm text-indigo-100">Duże przyciski w jednym miejscu, ekran nie gaśnie</span>
        </span>
        <span className="grid h-12 w-12 place-items-center rounded-full bg-white/20 text-xl" aria-hidden>
          🚗
        </span>
      </Link>

      <CommandBar autoFocus={akcja === "mow"} />

      {meeting ? (
        <MeetingPlanner remindId={przypomnij && /^[a-f0-9]{64}$/.test(przypomnij) ? przypomnij : null} />
      ) : notes ? (
        <NotesTab />
      ) : calendar ? (
        <CalendarTab />
      ) : mails ? (
        <>
          <Link href="/czeka" className={`${card} flex items-center justify-between transition hover:bg-slate-50 dark:hover:bg-slate-800/60`}>
            <span>
              <span className="block font-medium">Czekają na odpowiedź</span>
              <span className="block text-sm text-slate-500">Ważne maile bez Twojej odpowiedzi od kilku dni</span>
            </span>
            <span aria-hidden className="text-slate-400">
              ›
            </span>
          </Link>
          <section className={card}>
            <DataPreview mailsOnly />
          </section>
        </>
      ) : (
        <>
          <section className={card}>
            <h2 className="font-medium">Twoje briefy</h2>
            <div className="mt-3">
              <BriefNow />
            </div>
            <div className="mt-4">
              <BriefHistory limit={4} />
            </div>
          </section>

          <VoiceSettings />
        </>
      )}

      <div className="flex justify-center pt-2">
        <LogoutButton />
      </div>
    </div>
  );
}

function Tab({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`rounded-full py-2 text-center transition ${active ? "bg-indigo-700 text-white shadow-sm" : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"}`}
    >
      {children}
    </Link>
  );
}
