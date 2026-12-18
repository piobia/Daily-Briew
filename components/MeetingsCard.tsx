"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { getJson, getSession, send } from "@/lib/client/api";
import { CALENDAR_CHANGED_EVENT, MEETINGS_CHANGED_EVENT, NEW_MEETING_EVENT } from "@/lib/client/speech";
import type { MeetingItem } from "@/lib/meeting/overview";
import { zonedTime } from "@/lib/time";
import { MailEvents } from "./MailEvents";
import { btnPrimary, btnSecondary } from "./Ui";

/*
 * Karta „Spotkania” na ekranie „Mój dzień”: duży przycisk „Umów spotkanie” i dwie zakładki.
 * Organizuję: spotkania, na które ja zapraszam (tylko ja zmieniam ich termin).
 * Zaproszenia: spotkania, na które ktoś zaprasza mnie (potwierdzam albo proszę o inny termin).
 */

type Tab = "org" | "inv";
type Overview = { organizing: MeetingItem[]; invited: MeetingItem[] };
type Form = { id: string; kind: "change" | "reschedule" | "decline" | "cancel" };
type Slot = { start: string; end: string };

const TZ = "Europe/Warsaw";
const hm = (iso: string) => new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const day = (iso: string) => new Date(iso).toLocaleDateString("pl-PL", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
const when = (s: string | null, e: string | null) => (s && e ? `${day(s)}, ${hm(s)}–${hm(e)}` : "termin do ustalenia");
const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
function toIso(date: string, time: string): string | null {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  if (!y || !m || !d || Number.isNaN(hh) || Number.isNaN(mm)) return null;
  return zonedTime(y, m, d, hh, mm).toISOString();
}

const tone = {
  gray: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
  amber: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  green: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100",
  indigo: "bg-indigo-100 text-indigo-900 dark:bg-indigo-900/50 dark:text-indigo-100",
  red: "bg-rose-100 text-rose-900 dark:bg-rose-900/40 dark:text-rose-100",
};

/** Nazwa stanu i kolor plakietki; te same słowa po obu stronach. */
function badge(it: MeetingItem, tab: Tab): { text: string; cls: string } {
  switch (it.status) {
    case "confirmed":
      return { text: "Potwierdzone", cls: tone.green };
    case "change_requested":
      return { text: "Prośba o zmianę terminu", cls: tone.amber };
    case "declined":
      return { text: "Odmówione", cls: tone.red };
    case "cancelled":
      return { text: "Odwołane", cls: tone.gray };
    case "choose":
      return { text: "Wybierz termin", cls: tone.amber };
    case "expired":
      return { text: "Wygasło", cls: tone.gray };
    default:
      return tab === "inv" ? { text: "Czeka na Ciebie", cls: tone.indigo } : { text: "Czeka na odpowiedź", cls: tone.gray };
  }
}

/** Czy pozycja czeka na mój ruch (licznik przy zakładce). */
const needsMe = (it: MeetingItem, tab: Tab) => !it.archived && (tab === "inv" ? it.status === "pending" : it.status === "change_requested" || it.status === "choose");

export function MeetingsCard({ initialTab = "org" }: { initialTab?: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [data, setData] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ id: string; text: string } | null>(null);
  const [archive, setArchive] = useState(false);
  /** Propozycje „Z maili” czekające na decyzję (doliczane do licznika Zaproszeń). */
  const [fromMail, setFromMail] = useState(0);
  const csrf = useRef("");
  const ref = useRef<HTMLElement>(null);

  const apply = useCallback((r: { ok: boolean; data: Overview }) => {
    if (r.ok) {
      setData(r.data);
      setFailed(false);
    } else setFailed(true);
  }, []);
  const load = useCallback(() => getJson<Overview>("/api/invites").then(apply), [apply]);

  useEffect(() => {
    getJson<Overview>("/api/invites").then(apply);
    const again = () => void load();
    window.addEventListener(CALENDAR_CHANGED_EVENT, again);
    window.addEventListener(MEETINGS_CHANGED_EVENT, again);
    return () => {
      window.removeEventListener(CALENDAR_CHANGED_EVENT, again);
      window.removeEventListener(MEETINGS_CHANGED_EVENT, again);
    };
  }, [load, apply]);

  useEffect(() => {
    // Z powiadomienia (?spotkania=…): od razu do karty.
    if (new URLSearchParams(window.location.search).get("spotkania")) ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  async function token() {
    if (!csrf.current) csrf.current = (await getSession())?.csrfToken ?? "";
    return csrf.current;
  }

  /** Jedno wywołanie API z przycisku: przy błędzie komunikat zostaje pod pozycją, przy sukcesie świeża lista. */
  async function act(id: string, url: string, body: unknown, okText?: string) {
    setBusy(true);
    setMsg(null);
    const r = await send<{ note?: string | null; ok?: boolean }>("POST", url, await token(), body);
    setBusy(false);
    if (!r.ok) return setMsg({ id, text: "Nie udało się. Spróbuj jeszcze raz." });
    // /api/meetings/…/change zwraca ok + opis; pozostałe: note = powód odmowy.
    const success = r.data.ok ?? !r.data.note;
    const text = success ? (r.data.ok ? r.data.note : okText) : r.data.note;
    setMsg(text ? { id, text } : null);
    if (!success) return;
    setForm(null);
    window.dispatchEvent(new CustomEvent(CALENDAR_CHANGED_EVENT));
  }

  const items = data ? (tab === "org" ? data.organizing : data.invited) : [];
  const active = items.filter((i) => !i.archived);
  const old = items.filter((i) => i.archived);
  const orgCount = data ? data.organizing.filter((i) => !i.archived).length : 0;
  const invNeeds = (data ? data.invited.filter((i) => needsMe(i, "inv")).length : 0) + fromMail;
  const orgNeeds = data ? data.organizing.filter((i) => needsMe(i, "org")).length : 0;

  function tabBtn(t: Tab, label: string, count: number, alert: boolean) {
    const on = tab === t;
    return (
      <button
        role="tab"
        aria-selected={on}
        onClick={() => {
          setTab(t);
          setForm(null);
          setMsg(null);
          setArchive(false);
        }}
        className={`flex h-11 items-center justify-center gap-2 rounded-xl text-[15px] font-medium transition ${on ? "bg-indigo-700 text-white shadow-sm" : "text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"}`}
      >
        {label}
        {count > 0 && (
          <span className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-bold ${alert ? "bg-amber-400 text-amber-950" : on ? "bg-white/25 text-white" : "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200"}`}>{count}</span>
        )}
      </button>
    );
  }

  return (
    <section ref={ref} id="spotkania" className="scroll-mt-4 space-y-4 rounded-3xl border border-indigo-200/80 bg-gradient-to-b from-indigo-50/80 to-white/80 p-4 shadow-sm backdrop-blur dark:border-indigo-900/60 dark:from-indigo-950/50 dark:to-slate-900/70">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-200" aria-hidden>
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="5" width="18" height="16" rx="3" />
            <path d="M3 10h18M8 3v4M16 3v4" />
          </svg>
        </span>
        <div>
          <h2 className="text-lg font-semibold">Spotkania</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">Zapraszaj, potwierdzaj i uzgadniaj terminy</p>
        </div>
      </div>

      <button onClick={() => window.dispatchEvent(new CustomEvent(NEW_MEETING_EVENT))} className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-indigo-700 text-lg font-semibold text-white shadow-lg shadow-indigo-600/20 transition hover:bg-indigo-800 active:scale-[0.99]">
        <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
          <path d="M12 5v14M5 12h14" />
        </svg>
        Umów spotkanie
      </button>

      <div role="tablist" aria-label="Rodzaj spotkań" className="grid grid-cols-2 gap-1 rounded-2xl border border-slate-200 bg-white/70 p-1 dark:border-slate-800 dark:bg-slate-950/60">
        {tabBtn("org", "Organizuję", orgCount, orgNeeds > 0)}
        {tabBtn("inv", "Zaproszenia", invNeeds, invNeeds > 0)}
      </div>
      <p className="-mt-1 px-1 text-[13px] text-slate-600 dark:text-slate-400">
        {tab === "org" ? "Spotkania, na które Ty zapraszasz. Tylko Ty zmieniasz ich termin." : "Spotkania, na które ktoś zaprasza Ciebie. Możesz potwierdzić albo poprosić o inny termin."}
      </p>

      {!data && !failed && <p className="px-1 text-sm text-slate-500">Wczytuję…</p>}
      {failed && (
        <p className="px-1 text-sm text-rose-700 dark:text-rose-400">
          Nie udało się wczytać spotkań. <button className="underline" onClick={() => void load()}>Spróbuj ponownie</button>
        </p>
      )}
      {data && !active.length && (
        <p className="rounded-2xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500 dark:border-slate-700">
          {tab === "org" ? "Nie organizujesz teraz żadnego spotkania. Dotknij „Umów spotkanie”." : "Nie masz zaproszeń czekających na odpowiedź."}
        </p>
      )}

      <ul className="space-y-3">
        {active.map((it) => (
          <Row key={`${it.kind}-${it.id}`} it={it} tab={tab} form={form?.id === it.id ? form : null} setForm={setForm} busy={busy} msg={msg?.id === it.id ? msg.text : null} act={act} />
        ))}
      </ul>

      {old.length > 0 && (
        <div>
          <button onClick={() => setArchive((a) => !a)} aria-expanded={archive} className="w-full py-2 text-center text-sm font-medium text-indigo-700 dark:text-indigo-300">
            {archive ? "Ukryj archiwum" : `Archiwum: minione, odwołane i odmówione (${old.length}) ›`}
          </button>
          {archive && (
            <ul className="mt-2 space-y-2 opacity-80">
              {old.map((it) => (
                <Row key={`${it.kind}-${it.id}`} it={it} tab={tab} form={null} setForm={setForm} busy={busy} msg={null} act={act} archived />
              ))}
            </ul>
          )}
        </div>
      )}
      {/* Zawsze zamontowane (ukryte poza Zaproszeniami), żeby licznik przy zakładce był od razu. */}
      <div hidden={tab !== "inv"}>
        <MailEvents onCount={setFromMail} />
      </div>
      {tab === "org" && data?.organizing.some((i) => i.kind === "request") && (
        <Link href="/?widok=spotkanie" className="block text-center text-sm text-slate-600 underline dark:text-slate-400">
          Prośby o termin wysłane mailem: szczegóły
        </Link>
      )}
    </section>
  );
}

type Act = (id: string, url: string, body: unknown, ok?: string) => Promise<void>;

function Row({ it, tab, form, setForm, busy, msg, act, archived }: { it: MeetingItem; tab: Tab; form: Form | null; setForm: (f: Form | null) => void; busy: boolean; msg: string | null; act: Act; archived?: boolean }) {
  const b = badge(it, tab);
  const who = it.kind === "google" ? `z Kalendarza Google${it.who ? ` · ${it.who}` : ""}` : tab === "org" ? `z ${it.who}${it.kind === "request" ? " · prośba mailem" : ""}` : `zaprasza ${it.who}`;
  const inviteUrl = `/api/invites/${it.id}`;
  const open = (kind: Form["kind"]) => setForm({ id: it.id, kind });
  const p = "min-h-11";

  let detail: React.ReactNode = null;
  if (it.status === "change_requested" && it.change) {
    detail =
      tab === "org" ? (
        <>
          <span className="font-medium">{it.who}</span> prosi o {when(it.change.start, it.change.end)}.{it.change.note ? ` „${it.change.note}”` : ""} Termin zmieni się dopiero po Twoim zatwierdzeniu.
        </>
      ) : (
        <>Twoja prośba: {when(it.change.start, it.change.end)}. Czeka na decyzję organizatora, do tego czasu obowiązuje obecny termin.</>
      );
  } else if (it.status === "declined" && it.note) detail = <>Wiadomość: „{it.note}”</>;
  else if (it.status === "choose") detail = <>Odpowiedź od {it.who}: wybierz jeden z zaznaczonych terminów.</>;

  let actions: React.ReactNode = null;
  if (!archived && !form) {
    if (it.kind === "google")
      actions = (
        <>
          <button disabled={busy} className={`${btnPrimary} ${p}`} onClick={() => void act(it.id, "/api/invites/google", { ...it.google, eventId: it.id, response: "accepted" }, "Zaakceptowano. Organizator dostał odpowiedź.")}>Akceptuję</button>
          <button disabled={busy} className={`${btnSecondary} ${p}`} onClick={() => void act(it.id, "/api/invites/google", { ...it.google, eventId: it.id, response: "declined" }, "Odrzucono. Organizator dostał odpowiedź.")}>Odrzucam</button>
        </>
      );
    else if (it.kind === "request")
      actions =
        it.status === "change_requested" ? (
          <>
            <button disabled={busy} className={`${btnPrimary} ${p}`} onClick={() => void act(it.id, `/api/meetings/${it.id}/change`, { op: "approve" })}>Zatwierdź zmianę</button>
            <button disabled={busy} className={`${btnSecondary} ${p}`} onClick={() => void act(it.id, `/api/meetings/${it.id}/change`, { op: "keep" })}>Zostaw obecny termin</button>
          </>
        ) : (
          <Link href="/?widok=spotkanie" className={`${it.status === "choose" ? btnPrimary : btnSecondary} ${p} inline-flex items-center`}>
            {it.status === "choose" ? "Wybierz termin" : "Szczegóły"}
          </Link>
        );
    else if (tab === "inv")
      actions =
        it.status === "change_requested" ? (
          <button disabled={busy} className={`${btnSecondary} ${p}`} onClick={() => void act(it.id, inviteUrl, { op: "withdraw_change" })}>Wycofaj prośbę</button>
        ) : (
          <>
            {it.status === "pending" && <button disabled={busy} className={`${btnPrimary} ${p}`} onClick={() => void act(it.id, inviteUrl, { op: "confirm" })}>Potwierdzam</button>}
            <button disabled={busy} className={`${btnSecondary} ${p}`} onClick={() => open("change")}>Poproś o inny termin</button>
            <button disabled={busy} className={`${p} px-2 text-slate-600 dark:text-slate-400`} onClick={() => open("decline")}>Odmów</button>
          </>
        );
    else
      actions =
        it.status === "change_requested" ? (
          <>
            <button disabled={busy} className={`${btnPrimary} ${p}`} onClick={() => void act(it.id, inviteUrl, { op: "approve_change" })}>Zatwierdź zmianę</button>
            <button disabled={busy} className={`${btnSecondary} ${p}`} onClick={() => void act(it.id, inviteUrl, { op: "keep" })}>Zostaw obecny termin</button>
            <button disabled={busy} className={`${p} px-2 text-indigo-700 dark:text-indigo-300`} onClick={() => open("reschedule")}>Zaproponuj inny termin</button>
          </>
        ) : (
          <>
            <button disabled={busy} className={`${btnSecondary} ${p}`} onClick={() => open("reschedule")}>Zaproponuj inny termin</button>
            <button disabled={busy} className={`${p} px-2 text-slate-600 dark:text-slate-400`} onClick={() => open("cancel")}>Odwołaj</button>
          </>
        );
  }

  return (
    <li className="space-y-2 rounded-2xl border border-slate-200 bg-white/90 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold">{it.title}</p>
          <p className="break-words text-sm text-slate-600 dark:text-slate-400">{who}</p>
        </div>
        <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${b.cls}`}>{b.text}</span>
      </div>
      <p className="flex items-center gap-1.5 text-sm text-slate-700 dark:text-slate-300">
        <svg viewBox="0 0 24 24" className="h-4 w-4 text-indigo-500" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
        {when(it.start, it.end)}
      </p>
      {detail && <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">{detail}</p>}
      {actions && <div className="flex flex-wrap gap-2 pt-1">{actions}</div>}
      {form && <InviteForm it={it} form={form} busy={busy} act={act} close={() => setForm(null)} />}
      {msg && (
        <p className="text-sm text-slate-700 dark:text-slate-300" role="status">
          {msg}
        </p>
      )}
    </li>
  );
}

/** Formularze pod pozycją: prośba o inny termin, nowy termin od organizatora, odmowa, odwołanie. */
function InviteForm({ it, form, busy, act, close }: { it: MeetingItem; form: Form; busy: boolean; act: Act; close: () => void }) {
  const [slots, setSlots] = useState<Slot[] | null>(form.kind === "change" ? null : []);
  const [pick, setPick] = useState<string | null>(null);
  const [own, setOwn] = useState(form.kind === "reschedule");
  // Domyślnie dzień spotkania, ale nie wcześniej niż jutro.
  const [date, setDate] = useState(() => {
    const tomorrow = Date.now() + 86400_000;
    return ymd(new Date(Math.max(it.start ? new Date(it.start).getTime() : 0, tomorrow)));
  });
  const [today] = useState(() => ymd(new Date()));
  const [time, setTime] = useState(it.start ? hm(it.start) : "10:00");
  const [note, setNote] = useState("");
  const url = `/api/invites/${it.id}`;

  useEffect(() => {
    if (form.kind !== "change") return;
    void getJson<{ slots?: Slot[] }>(`${url}/slots`).then((r) => setSlots(r.ok ? (r.data.slots ?? []) : []));
  }, [form.kind, url]);

  const chosen = own ? toIso(date, time) : pick;
  const box = "space-y-3 rounded-2xl border border-indigo-200 bg-indigo-50/60 p-3 dark:border-indigo-900 dark:bg-indigo-950/40";
  const input = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 dark:border-slate-700 dark:bg-slate-950";

  if (form.kind === "cancel")
    return (
      <div className={box}>
        <p className="text-sm">Odwołać spotkanie? Wpis zniknie z Twojego kalendarza, a {it.who} dostanie odwołanie.</p>
        <div className="flex flex-wrap gap-2">
          <button disabled={busy} className="min-h-11 rounded-xl bg-rose-700 px-4 font-medium text-white disabled:opacity-50" onClick={() => void act(it.id, url, { op: "cancel" })}>Tak, odwołaj</button>
          <button disabled={busy} className={`${btnSecondary} min-h-11`} onClick={close}>Nie</button>
        </div>
      </div>
    );

  if (form.kind === "decline")
    return (
      <div className={box}>
        <label className="block text-sm font-medium">
          Wiadomość do organizatora (opcjonalnie)
          <textarea value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} rows={2} className={`mt-1 ${input}`} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button disabled={busy} className="min-h-11 rounded-xl bg-rose-700 px-4 font-medium text-white disabled:opacity-50" onClick={() => void act(it.id, url, { op: "decline", note: note.trim() || null })}>Odmów</button>
          <button disabled={busy} className={`${btnSecondary} min-h-11`} onClick={close}>Anuluj</button>
        </div>
      </div>
    );

  const change = form.kind === "change";
  return (
    <div className={box}>
      <p className="font-medium">{change ? "Poproś o inny termin" : "Zaproponuj inny termin"}</p>
      {change && (
        <>
          <p className="text-sm text-slate-600 dark:text-slate-400">Wolne terminy organizatora (widzisz tylko godziny, bez szczegółów jego kalendarza):</p>
          {slots === null ? (
            <p className="text-sm text-slate-500">Sprawdzam wolne terminy…</p>
          ) : slots.length ? (
            <div className="grid grid-cols-2 gap-2">
              {slots.map((s) => (
                <button key={s.start} type="button" aria-pressed={!own && pick === s.start} onClick={() => { setOwn(false); setPick(s.start); }} className={`min-h-11 rounded-xl border-2 px-2 text-sm transition ${!own && pick === s.start ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-950"}`}>
                  {day(s.start)}, {hm(s.start)}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-500">Nie znalazłem wolnych okien organizatora w najbliższych dwóch tygodniach. Podaj własny termin.</p>
          )}
          <button type="button" onClick={() => setOwn((o) => !o)} aria-expanded={own} className="text-sm font-medium text-indigo-700 underline dark:text-indigo-300">
            {own ? "Wybierz z wolnych terminów" : "Inny dzień i godzina"}
          </button>
        </>
      )}
      {own && (
        <div className="grid grid-cols-2 gap-2">
          <label className="text-sm">
            Dzień
            <input type="date" value={date} min={today} onChange={(e) => setDate(e.target.value)} className={`mt-1 ${input}`} />
          </label>
          <label className="text-sm">
            Godzina
            <input type="time" value={time} step={900} onChange={(e) => setTime(e.target.value)} className={`mt-1 ${input}`} />
          </label>
        </div>
      )}
      {change && (
        <label className="block text-sm">
          Wiadomość do organizatora (opcjonalnie)
          <textarea value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} rows={2} className={`mt-1 ${input}`} />
        </label>
      )}
      <p className="text-sm text-indigo-900 dark:text-indigo-200">
        {change ? "Termin zmieni się dopiero, gdy organizator zatwierdzi prośbę. Do tego czasu obowiązuje obecny." : `Wpis w kalendarzu przesunie się od razu, a ${it.who} dostanie prośbę o potwierdzenie nowego terminu.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          disabled={busy || !chosen}
          className={`${btnPrimary} min-h-11`}
          onClick={() => void act(it.id, url, change ? { op: "request_change", start: chosen, note: note.trim() || null } : { op: "reschedule", start: chosen })}
        >
          {change ? "Wyślij prośbę" : "Zapisz nowy termin"}
        </button>
        <button disabled={busy} className={`${btnSecondary} min-h-11`} onClick={close}>Anuluj</button>
      </div>
    </div>
  );
}
