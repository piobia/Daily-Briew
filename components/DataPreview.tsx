"use client";
import { useEffect, useState } from "react";
import type { AccountView } from "@/lib/accounts/view";
import { getJson } from "@/lib/client/api";
import { trashThread } from "@/lib/client/trash";

type Mail = {
  id: string;
  threadId: string;
  accountId: string;
  from: { name: string; address: string };
  subject: string;
  date: string;
  snippet: string | null;
  important: boolean;
  labels: string[];
};
type Event = { id: string; title: string; start: string; end: string; allDay: boolean; location: string | null; declined: boolean; accountIds: string[] };
type Preview = {
  accounts: { accountId: string; error: string | null; mailCount: number; excludedCount: number }[];
  mails: Mail[];
  events: Event[];
  conflicts: { a: string; b: string }[];
  shortGaps: { before: string; after: string; minutes: number }[];
};

/** Wątek w Gmailu na właściwym koncie (authuser = adres konta). */
function gmailUrl(email: string | undefined, threadId: string): string {
  const user = email ? `?authuser=${encodeURIComponent(email)}` : "";
  return `https://mail.google.com/mail/${user}#all/${encodeURIComponent(threadId)}`;
}

const ERRORS: Record<string, string> = {
  needs_reconnect: "wymaga ponownego podłączenia",
  insufficient_scope: "brak uprawnień (sprawdź zgodę lub zaufanie w Workspace)",
  google_error: "błąd Google, spróbuj później",
};

const time = (iso: string) => new Date(iso).toLocaleTimeString("pl-PL", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit" });
const day = (iso: string) => new Date(iso).toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw", weekday: "long", day: "numeric", month: "long" });

/** Podgląd danych briefu. `mailsOnly`: sama lista maili (zakładka „Maile” na ekranie głównym). */
export function DataPreview({ mailsOnly = false }: { mailsOnly?: boolean }) {
  const [data, setData] = useState<Preview | null>(null);
  const [accounts, setAccounts] = useState<Map<string, AccountView>>(new Map());
  const [error, setError] = useState(false);
  const [gone, setGone] = useState<Set<string>>(new Set());

  useEffect(() => {
    Promise.all([getJson<Preview>("/api/preview"), getJson<{ accounts: AccountView[] }>("/api/accounts")]).then(([p, a]) => {
      if (!p.ok) setError(true);
      else setData(p.data);
      if (a.ok) setAccounts(new Map(a.data.accounts.map((x) => [x.id, x])));
    });
  }, []);

  if (error) return <p>Nie udało się pobrać danych. Odśwież stronę.</p>;
  if (!data) return <p className="text-slate-500">Pobieram dane z Gmaila i Kalendarza…</p>;
  if (data.accounts.length === 0) return <p>Najpierw podłącz konto w zakładce „Konta”.</p>;

  const conflictIds = new Set(data.conflicts.flatMap((c) => [c.a, c.b]));
  const gapAfter = new Map(data.shortGaps.map((g) => [g.before, g.minutes]));
  const acc = (id: string) => accounts.get(id);
  const mails = data.mails.filter((m) => !gone.has(`${m.accountId}:${m.threadId}`));
  const mailList = (
    <section>
      <h2 className="text-lg font-medium">Maile z ostatnich 24 godzin</h2>
      <ul className="mt-2 space-y-2">
        {mails.length === 0 && <li className="text-slate-500">Brak nowych maili (po filtrach).</li>}
        {mails.map((m) => (
          <MailItem
            key={`${m.accountId}-${m.id}`}
            m={m}
            color={acc(m.accountId)?.color}
            email={acc(m.accountId)?.email}
            onTrashed={() => setGone((g) => new Set(g).add(`${m.accountId}:${m.threadId}`))}
          />
        ))}
      </ul>
    </section>
  );
  if (mailsOnly) return mailList;

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border border-slate-200/80 bg-white/80 p-5 text-sm shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
        {data.accounts.map((a) => (
          <p key={a.accountId}>
            <span className="mr-2 inline-block h-3 w-3 rounded-full" style={{ background: acc(a.accountId)?.color }} />
            {acc(a.accountId)?.label ?? "Konto"}:{" "}
            {a.error ? (
              <span className="text-amber-700 dark:text-amber-300">{ERRORS[a.error] ?? a.error}</span>
            ) : (
              <>
                {a.mailCount} maili, wykluczono {a.excludedCount}
              </>
            )}
          </p>
        ))}
      </section>

      <section>
        <h2 className="text-lg font-medium">Kalendarz: dziś i jutro do 12:00</h2>
        {data.conflicts.length > 0 && <p className="mt-1 text-sm text-red-700 dark:text-red-400">Konflikty: {data.conflicts.length}</p>}
        <ul className="mt-2 space-y-2">
          {data.events.length === 0 && <li className="text-slate-500">Brak wydarzeń w wybranych kalendarzach.</li>}
          {data.events.map((e, i) => {
            const d = day(e.start);
            const header = i === 0 || day(data.events[i - 1].start) !== d ? <p className="mt-3 text-sm font-medium capitalize">{d}</p> : null;
            return (
              <li key={`${e.id}-${e.start}`}>
                {header}
                <div className={`rounded-xl border p-3 ${conflictIds.has(e.id) ? "border-red-400" : "border-slate-200 dark:border-slate-800"} ${e.declined ? "opacity-50" : ""}`}>
                  <div className="flex items-center gap-2 text-sm text-slate-500">
                    {e.accountIds.map((id) => (
                      <span key={id} className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: acc(id)?.color }} />
                    ))}
                    {e.allDay ? "cały dzień" : `${time(e.start)}–${time(e.end)}`}
                    {conflictIds.has(e.id) && <span className="text-red-700 dark:text-red-400">konflikt</span>}
                    {e.declined && <span>odrzucone</span>}
                  </div>
                  <p>{e.title}</p>
                  {e.location && <p className="text-sm text-slate-500">{e.location}</p>}
                </div>
                {gapAfter.has(e.id) && (
                  <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                    {gapAfter.get(e.id) === 0 ? "Bez przerwy przed następnym" : `Tylko ${gapAfter.get(e.id)} min przerwy`}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {mailList}
    </div>
  );
}

const MAIL_ERRORS: Record<string, string> = {
  "metadata-only": "To konto jest ustawione na „tylko temat i nadawca”, więc treść nie jest pobierana.",
  excluded: "Ten mail jest na liście wykluczeń.",
  "needs-reconnect": "Konto trzeba podłączyć ponownie.",
};

/** Mail w podglądzie: dotknięcie rozwija treść w aplikacji; link do Gmaila obok. */
function MailItem({ m, color, email, onTrashed }: { m: Mail; color?: string; email?: string; onTrashed: () => void }) {
  const [open, setOpen] = useState(false);
  const [trashing, setTrashing] = useState(false);
  const [trashErr, setTrashErr] = useState<string | null>(null);

  async function trash() {
    setTrashing(true);
    setTrashErr(null);
    const e = await trashThread(m.accountId, m.threadId);
    setTrashing(false);
    if (e) setTrashErr(e);
    else onTrashed();
  }
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (!next || text !== null || loading) return;
    setLoading(true);
    setErr(null);
    const r = await getJson<{ text?: string; error?: string }>(`/api/preview/mail?konto=${encodeURIComponent(m.accountId)}&id=${encodeURIComponent(m.id)}`);
    setLoading(false);
    if (r.ok) setText(r.data.text || "(pusta treść)");
    else setErr(MAIL_ERRORS[r.data.error ?? ""] ?? "Nie udało się pobrać treści.");
  }

  return (
    <li className="rounded-xl border border-slate-200 transition hover:border-indigo-300 dark:border-slate-800 dark:hover:border-indigo-800">
      <div className="flex items-start">
        <button onClick={toggle} aria-expanded={open} className="block min-w-0 flex-1 p-3 text-left">
          <span className="flex items-center gap-2 text-sm text-slate-500">
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: color }} />
            {m.from.name} · {time(m.date)}
            {m.important && <span className="rounded bg-indigo-100 px-1.5 text-indigo-900 dark:bg-indigo-900/50 dark:text-indigo-100">ważny</span>}
            {m.labels.map((l) => (
              <span key={l} className="rounded bg-slate-200 px-1.5 dark:bg-slate-800">
                {l}
              </span>
            ))}
          </span>
          <span className="block font-medium">{m.subject}</span>
          {!open && m.snippet && <span className="block text-sm text-slate-600 dark:text-slate-400">{m.snippet}</span>}
        </button>
        <button
          type="button"
          onClick={() => void trash()}
          disabled={trashing}
          aria-label={`Do kosza: ${m.subject}`}
          title="Do kosza (30 dni na przywrócenie w Gmailu)"
          className="m-2 grid h-11 w-11 shrink-0 place-items-center rounded-xl text-rose-600 transition hover:bg-rose-50 active:scale-95 disabled:opacity-40 dark:text-rose-400 dark:hover:bg-rose-950/50"
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
          </svg>
        </button>
      </div>
      {trashErr && <p className="px-3 pb-2 text-sm text-amber-700 dark:text-amber-400">{trashErr}</p>}
      {open && (
        <div className="border-t border-slate-200 px-3 pb-3 pt-2 dark:border-slate-800">
          {loading && <p className="text-sm text-slate-500">Wczytuję treść…</p>}
          {err && <p className="text-sm text-amber-700 dark:text-amber-400">{err}</p>}
          {text !== null && <p className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</p>}
          <a href={gmailUrl(email, m.threadId)} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm font-medium text-indigo-700 hover:underline dark:text-indigo-300">
            Otwórz w Gmailu ↗
          </a>
        </div>
      )}
    </li>
  );
}
