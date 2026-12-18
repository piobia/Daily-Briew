"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { BriefPlayer } from "@/components/BriefPlayer";
import { TaskToCalendar } from "@/components/TaskToCalendar";
import { mailWebUrl } from "@/lib/mail-link";
import type { BriefAudio, BriefContent, CalendarView, MailRef, Script } from "@/lib/brief/types";
import { getJson, getSession, send } from "@/lib/client/api";
import { suggestCommand } from "@/lib/client/speech";

type Brief = {
  id: string;
  status: "queued" | "generating" | "done" | "failed";
  createdAt: string;
  accounts: { id: string; label: string; color: string; email: string; provider?: string }[];
  content: BriefContent | null;
  calendar: CalendarView | null;
  refs: Record<string, MailRef>;
  script: Script | null;
  audio: (Omit<BriefAudio, "updatedAt"> & { updatedAt: string }) | null;
  en?: {
    status: "pending" | "ready" | "failed";
    content: BriefContent | null;
    script: Script | null;
    audio: (Omit<BriefAudio, "updatedAt"> & { updatedAt: string }) | null;
    updatedAt: string;
  } | null;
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

/** Nagłówki sekcji w obu językach (angielski do nauki). */
const T = {
  pl: { action: "Do załatwienia", nothing: "Nic pilnego.", deadline: "termin", calendar: "Kalendarz", noEvents: "Brak wydarzeń.", allDay: "cały dzień", conflict: "konflikt", gap: (m: number) => `potem tylko ${m} min przerwy`, other: "Pozostałe maile", none: "Brak.", proposed: "Proponowane działania", showScript: "Pokaż skrypt mówiony", hideScript: "Ukryj skrypt mówiony" },
  en: { action: "Action required", nothing: "Nothing urgent.", deadline: "deadline", calendar: "Calendar", noEvents: "No events.", allDay: "all day", conflict: "conflict", gap: (m: number) => `then only a ${m}-minute break`, other: "Other emails", none: "None.", proposed: "Suggested actions", showScript: "Show spoken script", hideScript: "Hide spoken script" },
};
const LANG_KEY = "brief.lang";

const card = "rounded-3xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70";

/** assistant: karta asystenta pokazywana tuż pod odtwarzaczem. */
export function BriefView({ id, autoPlay = false, assistant }: { id: string; autoPlay?: boolean; assistant?: React.ReactNode }) {
  const [brief, setBrief] = useState<Brief | null>(null);
  const [audioConfigured, setAudioConfigured] = useState(false);
  const [reload, setReload] = useState(0);
  const [missing, setMissing] = useState(false);
  const [showScript, setShowScript] = useState(false);
  // Ostatnio wybrany język zostaje na kolejne briefy (o ile mają już wersję angielską).
  const [lang, setLang] = useState<"pl" | "en">(() => (typeof window !== "undefined" && localStorage.getItem(LANG_KEY) === "en" ? "en" : "pl"));
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState<string | null>(null);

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
      const enPending = b.en?.audio?.status === "pending" && Date.now() - new Date(b.en.audio.updatedAt).getTime() < 3 * 60_000;
      if (b.status === "queued" || b.status === "generating" || audioPending || enPending) setTimeout(load, 3000);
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

  const en = brief.en?.status === "ready" && brief.en.content && brief.en.script ? brief.en : null;
  const showEn = lang === "en" && !!en;
  const c = showEn ? en!.content! : brief.content;
  const script = showEn ? en!.script! : brief.script;
  const t = T[showEn ? "en" : "pl"];

  function pick(l: "pl" | "en") {
    setLang(l);
    localStorage.setItem(LANG_KEY, l);
  }

  async function translate() {
    const s = await getSession();
    if (!s) return setTranslateError("Sesja wygasła. Odśwież stronę.");
    setTranslating(true);
    setTranslateError(null);
    const r = await send<{ en?: Brief["en"]; error?: string }>("POST", `/api/briefs/${id}/translate`, s.csrfToken);
    setTranslating(false);
    if (!r.ok || !r.data.en) return setTranslateError(r.status === 409 && r.data.error === "translate-pending" ? "Tłumaczenie już trwa. Za chwilę odśwież." : "Nie udało się przetłumaczyć. Spróbuj jeszcze raz.");
    const translated = r.data.en;
    setBrief((b) => (b ? { ...b, en: translated } : b));
    pick("en");
    // Nagranie angielskiej wersji: serwer zaznacza „pending” od razu, a my odpytujemy, aż będzie gotowe.
    if (audioConfigured && !translated.audio) {
      void send("POST", `/api/briefs/${id}/audio?lang=en`, s.csrfToken).then(() => setReload((n) => n + 1));
      setTimeout(() => setReload((n) => n + 1), 1500);
    }
  }
  const accounts = new Map(brief.accounts.map((a) => [a.id, a]));
  const Dot = ({ accountId }: { accountId: string }) => (
    <span title={accounts.get(accountId)?.label} className="mr-1 inline-block h-2.5 w-2.5 rounded-full" style={{ background: accounts.get(accountId)?.color }} />
  );
  const mailName = (ref: string) => (accounts.get(brief.refs[ref]?.accountId ?? "")?.provider === "microsoft" ? "Outlook" : "Gmail");
  const gmail = (ref: string) => {
    const r = brief.refs[ref];
    const a = r && accounts.get(r.accountId);
    return r && a ? mailWebUrl(a, r.threadId) : null;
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
      <div className="flex flex-wrap items-center gap-3">
        {en ? (
          <div className="inline-flex rounded-full border border-slate-300 p-0.5 text-sm dark:border-slate-700" role="group" aria-label="Język briefu">
            {(["pl", "en"] as const).map((l) => (
              <button
                key={l}
                onClick={() => pick(l)}
                aria-pressed={(showEn ? "en" : "pl") === l}
                className={`rounded-full px-4 py-1 font-medium ${(showEn ? "en" : "pl") === l ? "bg-indigo-700 text-white" : "text-slate-600 dark:text-slate-300"}`}
              >
                {l.toUpperCase()}
              </button>
            ))}
          </div>
        ) : (
          <button onClick={() => void translate()} disabled={translating} className="rounded-full border border-indigo-300 px-4 py-1.5 text-sm font-medium text-indigo-700 disabled:opacity-60 dark:border-indigo-800 dark:text-indigo-300">
            {translating ? "Tłumaczę…" : "Przetłumacz na angielski"}
          </button>
        )}
        {translateError && <span className="text-sm text-rose-700 dark:text-rose-400">{translateError}</span>}
      </div>
      <p className="text-lg font-medium" lang={showEn ? "en" : "pl"}>
        {c.headline}
      </p>
      {script && (
        <BriefPlayer
          key={showEn ? "en" : "pl"}
          briefId={brief.id}
          title={brief.slot ? `Brief ${brief.slot.time}` : `Brief ${time(brief.createdAt)}`}
          audio={showEn ? en!.audio : brief.audio}
          audioConfigured={audioConfigured}
          script={script}
          autoPlay={autoPlay && !showEn}
          lang={showEn ? "en" : "pl"}
          onAudioChange={() => setReload((n) => n + 1)}
        />
      )}
      {assistant}

      <section className={card}>
        <h2 className="font-medium">{t.action}</h2>
        {!c.actionRequired.length && <p className="mt-2 text-sm text-slate-500">{t.nothing}</p>}
        <ul className="mt-2 space-y-3">
          {c.actionRequired.map((a) => {
            const href = gmail(a.ref);
            return (
              <li key={a.ref}>
                <Dot accountId={a.accountId} />
                {a.vip && <span title="VIP">★ </span>}
                <b>{a.from}</b>: {a.ask}
                {(a.deadline.text || a.deadline.date) && <span className="text-red-700 dark:text-red-400"> · {t.deadline}: {a.deadline.text || a.deadline.date}</span>}
                {href && (
                  <a href={href} target="_blank" rel="noopener noreferrer" className="ml-2 text-sm underline">
                    {mailName(a.ref)}
                  </a>
                )}
                {!showEn && <TaskToCalendar briefId={brief.id} refName={a.ref} date={a.deadline.date} from={a.from} ask={a.ask} />}
              </li>
            );
          })}
        </ul>
      </section>

      <section className={card}>
        <h2 className="font-medium">{t.calendar}</h2>
        {!brief.calendar.events.length && <p className="mt-2 text-sm text-slate-500">{t.noEvents}</p>}
        <ul className="mt-2 space-y-2">
          {brief.calendar.events.map((e, i, all) => (
            <li key={e.ref} className={e.conflict ? "rounded-lg bg-red-50 p-2 dark:bg-red-950/40" : ""}>
              {(i === 0 || day(all[i - 1].start) !== day(e.start)) && <p className="mt-2 text-xs uppercase text-slate-500">{day(e.start)}</p>}
              <span className="tabular-nums">{e.allDay ? t.allDay : `${time(e.start)}–${time(e.end)}`}</span>{" "}
              {e.accountIds.map((id) => (
                <Dot key={id} accountId={id} />
              ))}
              {e.title}
              {e.conflict && <span className="ml-2 text-sm text-red-700 dark:text-red-400">{t.conflict}</span>}
              {(notes.get(e.ref) ?? []).map((n, j) => (
                <p key={j} className="ml-4 text-sm text-slate-600 dark:text-slate-400">
                  {n}
                </p>
              ))}
              {gapAfter.has(e.ref) && <p className="ml-4 text-sm text-amber-700 dark:text-amber-400">{t.gap(gapAfter.get(e.ref)!)}</p>}
            </li>
          ))}
        </ul>
      </section>

      <section className={card}>
        <h2 className="font-medium">{t.other}</h2>
        {!c.otherEmails.length && <p className="mt-2 text-sm text-slate-500">{t.none}</p>}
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
                        {mailName(it.ref)}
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
        <h2 className="font-medium">{t.proposed}</h2>
        {!c.proposedActions.length && <p className="mt-2 text-sm text-slate-500">{t.none}</p>}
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

      {script && (
        <section className={card}>
          <button onClick={() => setShowScript(!showScript)} className="font-medium underline">
            {showScript ? t.hideScript : t.showScript}
          </button>
          {showScript && (
            <div className="mt-3 space-y-3 text-sm">
              {Object.values(script)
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
