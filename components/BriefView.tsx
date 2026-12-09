"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { BriefPlayer } from "@/components/BriefPlayer";
import type { BriefAudio, BriefContent, CalendarView, MailRef, Script } from "@/lib/brief/types";
import { getJson } from "@/lib/client/api";
import { suggestCommand } from "@/lib/client/speech";

type Brief = {
  id: string;
  status: "queued" | "generating" | "done" | "failed";
  createdAt: string;
  accounts: { id: string; label: string; color: string; email: string }[];
  content: BriefContent | null;
  calendar: CalendarView | null;
  refs: Record<string, MailRef>;
  script: Script | null;
  audio: (Omit<BriefAudio, "updatedAt"> & { updatedAt: string }) | null;
  slot: { label: string; time: string } | null;
  screenText: string | null;
  source: "model" | "fallback" | null;
  fallbackReason: string | null;
  model: string | null;
  usage: { inputTokens: number; outputTokens: number } | null;
  stats: { mailCount: number; excludedCount: number; accountErrors: { accountId: string; error: string }[] } | null;
};

const time = (iso: string) => new Date(iso).toLocaleTimeString("pl-PL", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit" });
const day = (iso: string) => new Date(iso).toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw", weekday: "long", day: "numeric", month: "long" });

const FALLBACK: Record<string, string> = {
  "no-api-key": "klucz Claude nie jest jeszcze ustawiony",
  refusal: "model odmówił odpowiedzi",
  truncated: "odpowiedź modelu była ucięta",
  "invalid-json": "odpowiedź modelu była niepoprawna",
  "schema-mismatch": "odpowiedź modelu nie pasowała do schematu",
  "api-auth": "klucz Claude jest nieprawidłowy",
  "api-rate-limit": "przekroczony limit zapytań Claude",
};

const card = "rounded-3xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70";

export function BriefView({ id, autoPlay = false }: { id: string; autoPlay?: boolean }) {
  const [brief, setBrief] = useState<Brief | null>(null);
  const [audioConfigured, setAudioConfigured] = useState(false);
  const [reload, setReload] = useState(0);
  const [missing, setMissing] = useState(false);
  const [showScript, setShowScript] = useState(false);

  useEffect(() => {
    let stop = false;
    async function load() {
      const r = await getJson<{ brief?: Brief; audioConfigured?: boolean }>(`/api/briefs/${id}`);
      if (stop) return;
      if (!r.ok || !r.data.brief) return setMissing(true);
      setBrief(r.data.brief);
      setAudioConfigured(!!r.data.audioConfigured);
      const b = r.data.brief;
      // Odpytujemy, dopóki pisze się tekst albo nagranie (nagranie powstaje po tekście).
      const audioPending = r.data.audioConfigured && b.status === "done" && (!b.audio || b.audio.status === "pending") && Date.now() - new Date(b.createdAt).getTime() < 5 * 60_000;
      if (b.status === "queued" || b.status === "generating" || audioPending) setTimeout(load, 3000);
    }
    load();
    return () => {
      stop = true;
    };
  }, [id, reload]);

  if (missing) return <p>Nie ma takiego briefu (mógł wygasnąć z historii).</p>;
  if (!brief) return <p className="text-slate-500">Wczytuję…</p>;
  if (brief.status === "failed") return <p>Nie udało się wygenerować tego briefu. Spróbuj „Brief teraz” jeszcze raz.</p>;
  if (brief.status !== "done" || !brief.content || !brief.calendar) return <p className="text-slate-500">Brief jeszcze się pisze…</p>;

  const c = brief.content;
  const accounts = new Map(brief.accounts.map((a) => [a.id, a]));
  const Dot = ({ accountId }: { accountId: string }) => (
    <span title={accounts.get(accountId)?.label} className="mr-1 inline-block h-2.5 w-2.5 rounded-full" style={{ background: accounts.get(accountId)?.color }} />
  );
  const gmail = (ref: string) => {
    const r = brief.refs[ref];
    const a = r && accounts.get(r.accountId);
    return r && a ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(a.email)}#all/${encodeURIComponent(r.threadId)}` : null;
  };
  const notes = new Map<string, string[]>();
  for (const n of c.calendarNotes) notes.set(n.eventRef, [...(notes.get(n.eventRef) ?? []), n.note]);
  const gapAfter = new Map(brief.calendar.shortGaps.map((g) => [g.beforeRef, g.minutes]));

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-500">
        {day(brief.createdAt)}, {time(brief.createdAt)}
        {brief.stats ? ` · ${brief.stats.mailCount} maili` : ""}
        {brief.stats?.excludedCount ? ` · wykluczono ${brief.stats.excludedCount}` : ""}
      </p>
      {brief.source === "fallback" && (
        <p className="rounded-lg bg-amber-100 p-3 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
          Brief awaryjny, złożony bez Claude: {FALLBACK[brief.fallbackReason ?? ""] ?? "Claude był niedostępny"}.
        </p>
      )}
      {brief.stats?.accountErrors.map((e) => (
        <p key={e.accountId} className="rounded-lg bg-red-100 p-3 text-sm text-red-900 dark:bg-red-900/40 dark:text-red-100">
          Konto {accounts.get(e.accountId)?.label ?? ""} nie dało danych ({e.error}). Sprawdź je w zakładce „Konta”.
        </p>
      ))}
      <p className="text-lg font-medium">{c.headline}</p>
      {brief.script && (
        <BriefPlayer
          briefId={brief.id}
          title={brief.slot ? `Brief ${brief.slot.time}` : `Brief ${time(brief.createdAt)}`}
          audio={brief.audio}
          audioConfigured={audioConfigured}
          script={brief.script}
          autoPlay={autoPlay}
          onAudioChange={() => setReload((n) => n + 1)}
        />
      )}

      <section className={card}>
        <h2 className="font-medium">Do załatwienia</h2>
        {!c.actionRequired.length && <p className="mt-2 text-sm text-slate-500">Nic pilnego.</p>}
        <ul className="mt-2 space-y-3">
          {c.actionRequired.map((a) => {
            const href = gmail(a.ref);
            return (
              <li key={a.ref}>
                <Dot accountId={a.accountId} />
                {a.vip && <span title="VIP">★ </span>}
                <b>{a.from}</b>: {a.ask}
                {(a.deadline.text || a.deadline.date) && <span className="text-red-700 dark:text-red-400"> · termin: {a.deadline.text || a.deadline.date}</span>}
                {href && (
                  <a href={href} target="_blank" rel="noopener noreferrer" className="ml-2 text-sm underline">
                    Gmail
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className={card}>
        <h2 className="font-medium">Kalendarz</h2>
        {!brief.calendar.events.length && <p className="mt-2 text-sm text-slate-500">Brak wydarzeń.</p>}
        <ul className="mt-2 space-y-2">
          {brief.calendar.events.map((e, i, all) => (
            <li key={e.ref} className={e.conflict ? "rounded-lg bg-red-50 p-2 dark:bg-red-950/40" : ""}>
              {(i === 0 || day(all[i - 1].start) !== day(e.start)) && <p className="mt-2 text-xs uppercase text-slate-500">{day(e.start)}</p>}
              <span className="tabular-nums">{e.allDay ? "cały dzień" : `${time(e.start)}–${time(e.end)}`}</span>{" "}
              {e.accountIds.map((id) => (
                <Dot key={id} accountId={id} />
              ))}
              {e.title}
              {e.conflict && <span className="ml-2 text-sm text-red-700 dark:text-red-400">konflikt</span>}
              {(notes.get(e.ref) ?? []).map((n, j) => (
                <p key={j} className="ml-4 text-sm text-slate-600 dark:text-slate-400">
                  {n}
                </p>
              ))}
              {gapAfter.has(e.ref) && <p className="ml-4 text-sm text-amber-700 dark:text-amber-400">potem tylko {gapAfter.get(e.ref)} min przerwy</p>}
            </li>
          ))}
        </ul>
      </section>

      <section className={card}>
        <h2 className="font-medium">Pozostałe maile</h2>
        {!c.otherEmails.length && <p className="mt-2 text-sm text-slate-500">Brak.</p>}
        {c.otherEmails.map((g) => (
          <div key={g.group} className="mt-3">
            <p className="text-sm font-medium">{g.group}</p>
            <ul className="mt-1 space-y-1 text-sm">
              {g.items.map((it) => {
                const href = gmail(it.ref);
                return (
                  <li key={it.ref}>
                    <Dot accountId={it.accountId} />
                    {it.summary}
                    {href && (
                      <a href={href} target="_blank" rel="noopener noreferrer" className="ml-2 underline">
                        Gmail
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </section>

      <section className={card}>
        <h2 className="font-medium">Proponowane działania</h2>
        {!c.proposedActions.length && <p className="mt-2 text-sm text-slate-500">Brak.</p>}
        <ul className="mt-2 space-y-2 text-sm">
          {c.proposedActions.map((p, i) => (
            <li key={i}>
              {p.description}
              <button onClick={() => suggestCommand(p.suggestedCommand)} className="mt-1 block text-left text-indigo-700 underline dark:text-indigo-300">
                Użyj polecenia: „{p.suggestedCommand}”
              </button>
            </li>
          ))}
        </ul>
      </section>

      {brief.script && (
        <section className={card}>
          <button onClick={() => setShowScript(!showScript)} className="font-medium underline">
            {showScript ? "Ukryj skrypt mówiony" : "Pokaż skrypt mówiony"}
          </button>
          {showScript && (
            <div className="mt-3 space-y-3 text-sm">
              {Object.values(brief.script)
                .filter(Boolean)
                .map((t, i) => (
                  <p key={i}>{t}</p>
                ))}
            </div>
          )}
        </section>
      )}
      <p className="text-xs text-slate-500">
        {brief.model ? `Model: ${brief.model}` : ""}
        {brief.usage ? ` · tokeny: ${brief.usage.inputTokens} wejścia, ${brief.usage.outputTokens} wyjścia` : ""}
      </p>
      <Link href="/historia" className="text-sm underline">
        Historia briefów
      </Link>
    </div>
  );
}
