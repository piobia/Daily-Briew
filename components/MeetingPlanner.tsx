"use client";
import { Fragment, useCallback, useEffect, useState } from "react";
import { getJson, getSession, send } from "@/lib/client/api";
import { CONVERSATION_EVENT, CONVERSATION_KEY, MEETINGS_CHANGED_EVENT } from "@/lib/client/speech";
import { AGENDA_ACCEPT, fileSize } from "@/lib/meeting/agenda-client";
import { ContactInput } from "./ContactInput";
import { btnPrimary, btnSecondary, card } from "./Ui";

type Slot = { start: string; end: string };
type Person = { name: string; ok: boolean; problem?: string };
type Other = { alias: string; label: string; color: string };
type SlotsResponse = { slots: Slot[]; people: Person[]; others: Other[]; error?: string };
type ActionView = { id: string; summary: string; warning: string | null; confirmationsGiven: number; result: string | null };
type ActionResponse = { action: ActionView | null; note: string | null };
type ConfirmResponse = { state: "needs-second" | "done" | "failed"; question?: string; action: ActionView };
type Group = "czeka" | "wybierz" | "umowione" | "minione";
type Request = {
  id: string;
  inviteeEmail: string;
  title: string;
  minutes: number;
  status: "sent" | "answered" | "booked" | "cancelled";
  picked: Slot[];
  inviteeNote: string | null;
  booked: Slot | null;
  group: Group;
  reschedule: boolean;
  remindedAt: string | null;
  expired: boolean;
};
type AgendaFileView = { id: string; name: string; type: string; size: number };
type Editor = { m: Request; kind: "cancel" | "remind"; subject: string; body: string; notify: boolean };

const TZ = "Europe/Warsaw";
const DURATIONS = [15, 30, 45, 60, 90, 120];
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
const GROUPS: { id: Group; label: string }[] = [
  { id: "czeka", label: "Czeka na odpowiedź" },
  { id: "wybierz", label: "Do wybrania" },
  { id: "umowione", label: "Umówione" },
  { id: "minione", label: "Minione" },
];
function badge(m: Request): { text: string; tone: string } {
  const gray = "bg-slate-100 dark:bg-slate-800";
  if (m.group === "wybierz") return { text: "wybierz termin", tone: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100" };
  if (m.group === "umowione") return { text: "umówione", tone: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100" };
  if (m.group === "czeka") return { text: m.remindedAt ? "przypomniano" : "czeka", tone: gray };
  return { text: m.status === "cancelled" ? "odwołane" : m.status === "booked" ? "odbyło się" : "wygasło", tone: gray };
}

const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const hm = (iso: string) => new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const dayName = (iso: string) => new Date(iso).toLocaleDateString("pl-PL", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
const WEEKDAYS = ["Pn", "Wt", "Śr", "Cz", "Pt", "So", "Nd"];
/** Okresy do wyboru (dni); dowolny koniec przez „Do wybranej daty”. */
const PERIODS = [3, 7, 14, 21, 30, 60, 90, 180, 365];
const MAX_DAYS = 366;
/** Dłuższy okres: zamiast kalendarzyka dni przełączniki dni tygodnia. */
const GRID_DAYS = 62;
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400_000);
/** Kolejne dni okresu jako RRRR-MM-DD (bez stref: tylko daty). */
function periodDays(from: string, count: number): string[] {
  const [y, m, d] = from.split("-").map(Number);
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10));
}
/** 0 = poniedziałek … 6 = niedziela. */
const weekday = (iso: string) => (new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7;
const input = "w-full rounded-xl border border-slate-300 bg-white/80 px-3 py-2.5 dark:border-slate-700 dark:bg-slate-950/40";

/** Karta potwierdzenia akcji (wysyłka zaproszenia, umówienie terminu, wpis w kalendarzu). */
function Confirm({ action, question, busy, onConfirm, onCancel }: { action: ActionView; question?: string; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="space-y-2 rounded-2xl border-2 border-indigo-400 p-4 dark:border-indigo-700" aria-live="polite">
      <p className="font-medium">{action.summary}</p>
      {action.warning && <p className="text-sm text-slate-600 dark:text-slate-400">{action.warning}</p>}
      {question && <p className="font-semibold text-rose-700 dark:text-rose-300">{question}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button disabled={busy} onClick={onConfirm} className={btnPrimary}>
          {question ? "Tak, na pewno" : "Potwierdź"}
        </button>
        <button disabled={busy} onClick={onCancel} className={btnSecondary}>
          Anuluj
        </button>
      </div>
    </div>
  );
}

/**
 * Zakładka „Spotkanie”. Zaproszenie: druga osoba dostaje mail z linkiem, zaznacza pasujące
 * godziny spośród Twoich wolnych okien (nie widzi Twoich spotkań), a Ty wybierasz termin.
 * Każdy mail i wpis wychodzi dopiero po „Potwierdź”.
 */
export function MeetingPlanner({
  remindId = null,
  compact = false,
  sharedTitle,
  onTitleChange,
}: {
  remindId?: string | null;
  /** Okno „Nowe spotkanie”: sam formularz prośby, bez karty, listy próśb i wspólnych okien. */
  compact?: boolean;
  /** Tytuł wspólny z „Znam termin” (przełączanie nie gubi wpisanego tytułu). */
  sharedTitle?: string;
  onTitleChange?: (t: string) => void;
}) {
  const [email, setEmail] = useState("");
  const [ownTitle, setOwnTitle] = useState("Spotkanie");
  const title = sharedTitle ?? ownTitle;
  const setTitle = onTitleChange ?? setOwnTitle;
  const [minutes, setMinutes] = useState(60);
  const [days, setDays] = useState(7);
  const [startDay] = useState(() => ymd(new Date()));
  /** „Do wybranej daty”: ostatni dzień okresu (RRRR-MM-DD), inaczej null. */
  const [untilDay, setUntilDay] = useState<string | null>(null);
  const [agenda, setAgenda] = useState("");
  const [file, setFile] = useState<AgendaFileView | null>(null);
  const [uploading, setUploading] = useState(false);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [dayStart, setDayStart] = useState("09:00");
  const [dayEnd, setDayEnd] = useState("17:00");
  const [requests, setRequests] = useState<Request[] | null>(null);
  const [others, setOthers] = useState<Other[]>([]);
  const [action, setAction] = useState<{ view: ActionView; where: string; question?: string } | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [withOther, setWithOther] = useState<string[]>([]);
  const [common, setCommon] = useState<SlotsResponse | null>(null);
  const [csrf, setCsrf] = useState("");

  async function token() {
    if (csrf) return csrf;
    const t = (await getSession())?.csrfToken ?? "";
    setCsrf(t);
    return t;
  }

  /** Mail do edycji przed wysłaniem: odwołanie (przeprosiny / „termin nieaktualny”) albo przypomnienie. */
  const openEditor = useCallback(async (m: Request, kind: Editor["kind"]) => {
    setNote(null);
    setAction(null);
    const rodzaj = kind === "remind" ? "przypomnienie" : m.status === "booked" ? "odwolanie" : "nieaktualne";
    const r = await getJson<{ subject: string; body: string }>(`/api/meetings/${m.id}/mail?rodzaj=${rodzaj}`);
    if (!r.ok) return setNote("Nie udało się przygotować maila.");
    setEditor({ m, kind, subject: r.data.subject, body: r.data.body, notify: true });
  }, []);

  const loadRequests = useCallback(() => getJson<{ items: Request[] }>("/api/meetings").then((r) => setRequests(r.ok ? r.data.items : [])), []);

  useEffect(() => {
    getJson<{ items: Request[] }>("/api/meetings").then((r) => {
      const items = r.ok ? r.data.items : [];
      setRequests(items);
      // Z powiadomienia „Przypomnij”: od razu mail do edycji dla tej prośby.
      if (!remindId) return;
      const m = items.find((x) => x.id === remindId);
      if (m && m.group === "czeka" && !m.remindedAt) void openEditor(m, "remind");
      else setNote("Tej prośby nie trzeba już przypominać: ktoś odpowiedział albo jest nieaktualna.");
    });
    getSession()
      .then((s) => {
        const t = s?.csrfToken ?? "";
        setCsrf(t);
        return send<SlotsResponse>("POST", "/api/meeting-slots", t, {});
      })
      .then((r) => r.ok && setOthers(r.data.others));
  }, [remindId, openEditor]);

  const period = periodDays(startDay, untilDay ? Math.min(MAX_DAYS, Math.max(1, dayDiff(startDay, untilDay) + 1)) : days);
  const chosenDays = period.filter((d) => !skipped.includes(d));

  /** Zakres dla prośby: okres i (gdy coś odznaczono) tylko wybrane dni. */
  function range() {
    const onlyDays = chosenDays.length < period.length ? chosenDays : undefined;
    return { from: period[0], to: period[period.length - 1], dayStart, dayEnd, ...(onlyDays ? { onlyDays } : {}) };
  }

  /** Plik idzie od razu na serwer; do prośby trafia tylko jego opis. */
  async function upload(f: File | null, el: HTMLInputElement) {
    el.value = "";
    if (!f) return;
    setNote(null);
    if (f.size > 15 * 1024 * 1024) return setNote("Plik jest większy niż 15 MB. Wstaw do opisu link z Dysku Google.");
    setUploading(true);
    try {
      const res = await fetch("/api/meetings/agenda", {
        method: "POST",
        headers: { "x-csrf-token": await token(), "x-file-name": encodeURIComponent(f.name), "Content-Type": "application/octet-stream" },
        body: f,
      });
      const j = res.ok ? ((await res.json()) as { file: AgendaFileView | null; note: string | null }) : null;
      if (j?.file) setFile(j.file);
      else setNote(j?.note ?? "Nie udało się wysłać pliku.");
    } catch {
      setNote("Nie udało się wysłać pliku.");
    } finally {
      setUploading(false);
    }
  }

  async function invite() {
    setBusy(true);
    setNote(null);
    setAction(null);
    const r = await send<ActionResponse>("POST", "/api/meetings", await token(), { email: email.trim(), title: title.trim() || "Spotkanie", minutes, ...range(), agenda: agenda.trim() || null, file });
    setBusy(false);
    if (!r.ok) return setNote("Nie udało się przygotować zaproszenia.");
    if (r.data.note) return setNote(r.data.note);
    if (r.data.action) setAction({ view: r.data.action, where: "invite" });
  }

  async function book(m: Request, s: Slot) {
    setBusy(true);
    setNote(null);
    const r = await send<ActionResponse>("POST", `/api/meetings/${m.id}/book`, await token(), { start: s.start });
    setBusy(false);
    if (!r.ok) return setNote("Nie udało się.");
    if (r.data.note) return setNote(r.data.note);
    if (r.data.action) setAction({ view: r.data.action, where: m.id });
  }

  async function confirm(a: ActionView) {
    setBusy(true);
    const r = await send<ConfirmResponse>("POST", `/api/actions/${a.id}/confirm`, await token(), { step: a.confirmationsGiven });
    setBusy(false);
    if (r.ok && r.data.state === "needs-second") {
      setAction((p) => (p ? { view: r.data.action, where: p.where, question: r.data.question ?? "Na pewno?" } : null));
      return;
    }
    setAction(null);
    setNote(r.ok ? (r.data.state === "done" ? `✓ ${r.data.action.result}` : (r.data.action.result ?? "Nie udało się.")) : "Nie udało się potwierdzić.");
    if (r.ok && r.data.state === "done") {
      if (action?.where === "invite") {
        setEmail("");
        setAgenda("");
        setFile(null);
      }
      void loadRequests();
      window.dispatchEvent(new CustomEvent(MEETINGS_CHANGED_EVENT));
    }
  }

  async function cancel(a: ActionView) {
    setAction(null);
    await send("POST", `/api/actions/${a.id}/reject`, await token());
  }

  async function remove(m: Request) {
    setRemoving(null);
    await send("DELETE", `/api/meetings/${m.id}`, await token());
    void loadRequests();
  }

  async function submitEditor(e: Editor) {
    setBusy(true);
    const path = e.kind === "remind" ? "remind" : "cancel";
    const payload = e.kind === "remind" ? { body: e.body } : { notify: e.notify, body: e.notify ? e.body : null };
    const r = await send<ActionResponse>("POST", `/api/meetings/${e.m.id}/${path}`, await token(), payload);
    setBusy(false);
    setEditor(null);
    if (!r.ok) return setNote("Nie udało się.");
    if (r.data.note) return setNote(r.data.note);
    if (r.data.action) setAction({ view: r.data.action, where: e.m.id });
  }

  async function reschedule(m: Request) {
    setBusy(true);
    setNote(null);
    setEditor(null);
    const r = await send<ActionResponse>("POST", `/api/meetings/${m.id}/reschedule`, await token(), { days: period.length, dayStart, dayEnd });
    setBusy(false);
    if (!r.ok) return setNote("Nie udało się przygotować nowych terminów.");
    if (r.data.note) return setNote(r.data.note);
    if (r.data.action) setAction({ view: r.data.action, where: m.id });
  }



  async function findCommon() {
    setBusy(true);
    setNote(null);
    const r = await send<SlotsResponse>("POST", "/api/meeting-slots", await token(), { find: { with: withOther, durationMinutes: minutes, from: period[0], to: period[Math.min(period.length, 14) - 1], dayStart, dayEnd } });
    setBusy(false);
    if (!r.ok) return setNote("Nie udało się sprawdzić kalendarzy.");
    if (r.data.error) return setNote(r.data.error);
    setCommon(r.data);
  }

  async function addCommon(s: Slot) {
    setBusy(true);
    let conv: string | null = null;
    try {
      conv = sessionStorage.getItem(CONVERSATION_KEY);
    } catch {
      conv = null;
    }
    const start = new Date(s.start);
    const r = await send<{ conversationId: string; action: ActionView | null; note: string | null }>("POST", "/api/calendar", await token(), {
      conversationId: conv,
      edit: { op: "create", title: title.trim() || "Spotkanie", date: ymd(start), time: hm(s.start), minutes },
    });
    setBusy(false);
    if (!r.ok) return setNote("Nie udało się przygotować wpisu.");
    window.dispatchEvent(new CustomEvent(CONVERSATION_EVENT, { detail: r.data.conversationId }));
    if (r.data.note) return setNote(r.data.note);
    if (r.data.action) setAction({ view: r.data.action, where: "common" });
  }

  const emailOk = EMAIL.test(email.trim());
  const confirmFor = (where: string) =>
    action?.where === where && (
      <Confirm action={action.view} question={action.question} busy={busy} onConfirm={() => void confirm(action.view)} onCancel={() => void cancel(action.view)} />
    );

  const small = "rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700";

  function mailEditor(e: Editor) {
    return (
      <div className="space-y-2 rounded-2xl border-2 border-indigo-400 p-3 dark:border-indigo-700">
        <p className="text-sm font-medium">{e.kind === "remind" ? "Przypomnienie" : e.m.status === "booked" ? "Odwołanie spotkania" : "Odwołanie prośby"}</p>
        {e.kind === "cancel" && e.m.status === "booked" && (
          <p className="text-sm text-slate-600 dark:text-slate-400">Wpis zniknie z Twojego kalendarza, a {e.m.inviteeEmail} od razu dostanie od Google odwołanie i wpis zniknie też z jego kalendarza.</p>
        )}
        {e.kind === "cancel" && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={e.notify} onChange={(x) => setEditor({ ...e, notify: x.target.checked })} />
            {e.m.status === "booked" ? "Dodatkowo wyślij mail z przeprosinami" : `Wyślij mail do ${e.m.inviteeEmail}`}
          </label>
        )}
        {(e.kind === "remind" || e.notify) && (
          <>
            <p className="text-xs text-slate-500">
              Do: {e.m.inviteeEmail} · Temat: {e.subject}
            </p>
            <textarea value={e.body} maxLength={3000} rows={8} onChange={(x) => setEditor({ ...e, body: x.target.value })} aria-label="Treść maila" className={`${input} text-sm`} />
            {e.kind === "remind" && <p className="text-xs text-slate-500">W miejsce [link] wstawię nowy link (stary przestanie działać).</p>}
          </>
        )}
        {e.kind === "cancel" && !e.notify && <p className="text-xs text-slate-500">Bez maila: link po prostu przestanie działać{e.m.status === "booked" ? ", a wpis zniknie z kalendarza" : ""}.</p>}
        <div className="grid grid-cols-2 gap-2">
          <button disabled={busy || ((e.kind === "remind" || e.notify) && !e.body.trim())} onClick={() => void submitEditor(e)} className={btnPrimary}>
            Dalej
          </button>
          <button disabled={busy} onClick={() => setEditor(null)} className={btnSecondary}>
            Anuluj
          </button>
        </div>
      </div>
    );
  }

  function renderItem(m: Request) {
    const b = badge(m);
    return (
      <div className="space-y-2 rounded-2xl border border-slate-200 p-3 dark:border-slate-800">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-medium">
              {m.title}
              {m.reschedule && <span className="ml-1 text-xs font-normal text-slate-500">(nowy termin)</span>}
            </p>
            <p className="truncate text-sm text-slate-500">{m.inviteeEmail}</p>
          </div>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${b.tone}`}>{b.text}</span>
        </div>
        {m.booked && (
          <p className="text-sm">
            {m.status === "cancelled" ? "✗" : "✓"} {dayName(m.booked.start)}, {hm(m.booked.start)}–{hm(m.booked.end)}
          </p>
        )}
        {m.inviteeNote && <p className="rounded-xl bg-slate-50 p-2 text-sm dark:bg-slate-800/60">„{m.inviteeNote}”</p>}
        {m.group === "wybierz" && (
          <div className="flex flex-wrap gap-2">
            {m.picked.map((s) => (
              <button key={s.start} disabled={busy} onClick={() => void book(m, s)} className="rounded-xl border border-indigo-400 px-3 py-2 text-sm tabular-nums dark:border-indigo-700">
                {dayName(s.start)} {hm(s.start)}
              </button>
            ))}
          </div>
        )}
        {editor?.m.id === m.id && mailEditor(editor)}
        {confirmFor(m.id)}
        {editor?.m.id !== m.id && action?.where !== m.id && (
          <div className="flex flex-wrap gap-2">
            {m.group === "czeka" && !m.remindedAt && (
              <button disabled={busy} onClick={() => void openEditor(m, "remind")} className={small}>
                Przypomnij
              </button>
            )}
            {m.group === "umowione" && (
              <button disabled={busy} onClick={() => void reschedule(m)} className={small}>
                Przełóż
              </button>
            )}
            {m.group !== "minione" && (
              <button disabled={busy} onClick={() => void openEditor(m, "cancel")} className={small}>
                {m.group === "umowione" ? "Usuń / odwołaj spotkanie" : "Odwołaj prośbę"}
              </button>
            )}
            {m.group === "umowione" ? null : removing === m.id ? (
              <>
                <button onClick={() => void remove(m)} className={`${small} border-rose-400 text-rose-700 dark:text-rose-300`}>
                  Na pewno usuń
                </button>
                <button onClick={() => setRemoving(null)} className={small}>
                  Nie
                </button>
              </>
            ) : (
              <button onClick={() => setRemoving(m.id)} className="px-1 text-xs text-slate-500 underline">
                🗑 Usuń z listy
              </button>
            )}
          </div>
        )}
        {removing === m.id && m.group !== "minione" && <p className="text-xs text-slate-500">Link przestanie działać, nikt nie dostanie maila.</p>}
      </div>
    );
  }

  const titleField = <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder={compact ? "Tytuł" : "Temat spotkania"} aria-label="Temat" className={input} />;
  const emailField = <ContactInput value={email} onChange={setEmail} placeholder={compact ? "Z kim (e-mail albo imię)" : "adres e-mail albo imię, np. anna@firma.pl"} label="Adres e-mail" className={input} />;
  const form = (
      <section className={compact ? "space-y-3" : `${card} space-y-4`} aria-label="Umów spotkanie">
        {compact ? (
          <p className="text-sm text-slate-600 dark:text-slate-400">Ta osoba dostanie mail z Twoimi wolnymi godzinami i zaznaczy pasujące. Nie zobaczy, co masz w kalendarzu.</p>
        ) : (
          <div>
            <h2 className="text-lg font-medium">Umów spotkanie</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Wpisz adres. Ta osoba dostanie mail z linkiem, zaznaczy pasujące godziny spośród Twoich wolnych okien i odeśle. Nie zobaczy, co masz w kalendarzu.
            </p>
          </div>
        )}
        {compact ? titleField : emailField}
        {compact ? emailField : titleField}
        <textarea
          value={agenda}
          maxLength={2000}
          rows={3}
          onChange={(e) => setAgenda(e.target.value)}
          placeholder={compact ? "Szczegóły i agenda (opcjonalnie)" : "Opis / agenda (opcjonalnie): o czym chcesz rozmawiać, link do materiałów"}
          aria-label="Opis lub agenda spotkania"
          className={`${input} text-sm`}
        />
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {file ? (
            <>
              <span className="truncate">📎 {file.name} ({fileSize(file.size)})</span>
              <button type="button" onClick={() => setFile(null)} className="text-xs text-slate-500 underline">
                Usuń plik
              </button>
            </>
          ) : (
            <label className={`${btnSecondary} cursor-pointer px-3 py-2 text-sm`}>
              {uploading ? "Wysyłam plik…" : "📎 Dołącz plik agendy (do 15 MB)"}
              <input type="file" accept={AGENDA_ACCEPT} className="sr-only" disabled={uploading} onChange={(e) => void upload(e.target.files?.[0] ?? null, e.target)} />
            </label>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <label>
            Długość
            <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} className={`${input} mt-1`}>
              {DURATIONS.map((m) => (
                <option key={m} value={m}>
                  {m < 60 ? `${m} min` : `${m / 60} h`.replace(".5", ",5")}
                </option>
              ))}
            </select>
          </label>
          <label>
            W ciągu
            <select
              value={untilDay ? "until" : String(days)}
              onChange={(e) => {
                if (e.target.value === "until") return setUntilDay(periodDays(startDay, days).at(-1)!);
                setUntilDay(null);
                setDays(Number(e.target.value));
              }}
              className={`${input} mt-1`}
            >
              {PERIODS.map((d) => (
                <option key={d} value={d}>
                  {d === 365 ? "rok" : `${d} dni`}
                </option>
              ))}
              <option value="until">Do wybranej daty…</option>
            </select>
            {untilDay && (
              <input
                type="date"
                value={untilDay}
                min={startDay}
                max={periodDays(startDay, MAX_DAYS).at(-1)}
                onChange={(e) => e.target.value && setUntilDay(e.target.value)}
                className={`${input} mt-1`}
                aria-label="Ostatni dzień okresu"
              />
            )}
          </label>
          <label>
            Od godziny
            <input type="time" value={dayStart} onChange={(e) => setDayStart(e.target.value)} className={`${input} mt-1`} />
          </label>
          <label>
            Do godziny
            <input type="time" value={dayEnd} onChange={(e) => setDayEnd(e.target.value)} className={`${input} mt-1`} />
          </label>
        </div>
        <div className="space-y-2" aria-label="Dni do zaproponowania">
          <div className="flex items-center justify-between text-sm">
            <span>
              Dni: {chosenDays.length} z {period.length}
            </span>
            <span className="flex gap-3 text-xs">
              <button type="button" onClick={() => setSkipped(period.filter((d) => weekday(d) >= 5))} className="underline">
                Tylko robocze
              </button>
              <button type="button" onClick={() => setSkipped([])} className="underline">
                Wszystkie
              </button>
            </span>
          </div>
          {period.length > GRID_DAYS ? (
            <div className="grid grid-cols-7 gap-1 text-center text-xs" aria-label="Dni tygodnia">
              {WEEKDAYS.map((w, i) => {
                const all = period.filter((d) => weekday(d) === i);
                const on = all.some((d) => !skipped.includes(d));
                return (
                  <button
                    key={w}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setSkipped((p) => (on ? [...new Set([...p, ...all])] : p.filter((x) => !all.includes(x))))}
                    className={`rounded-lg py-2 ${on ? "bg-indigo-600 text-white" : "border border-slate-300 text-slate-400 line-through dark:border-slate-700"}`}
                  >
                    {w}
                  </button>
                );
              })}
            </div>
          ) : (
          <div className="grid grid-cols-7 gap-1 text-center text-xs">
            {WEEKDAYS.map((w) => (
              <span key={w} className="text-slate-500">
                {w}
              </span>
            ))}
            {Array.from({ length: weekday(period[0]) }, (_, i) => (
              <span key={`pad${i}`} />
            ))}
            {period.map((d) => {
              const on = !skipped.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  aria-label={new Date(`${d}T12:00:00Z`).toLocaleDateString("pl-PL", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}
                  onClick={() => setSkipped((p) => (on ? [...p, d] : p.filter((x) => x !== d)))}
                  className={`rounded-lg py-1.5 tabular-nums ${on ? "bg-indigo-600 text-white" : "border border-slate-300 text-slate-400 line-through dark:border-slate-700"}`}
                >
                  {Number(d.slice(8))}
                </button>
              );
            })}
          </div>
          )}
        </div>
        {note && <p className="rounded-xl bg-slate-100 p-3 text-sm dark:bg-slate-800">{note}</p>}
        {confirmFor("invite") || (
          <button onClick={() => void invite()} disabled={busy || uploading || !emailOk || !chosenDays.length} className={`${btnPrimary} w-full py-3 ${compact ? "py-3.5 text-lg" : ""}`}>
            {busy ? "Przygotowuję…" : compact ? "Przygotuj prośbę o termin" : "Przygotuj zaproszenie"}
          </button>
        )}
        {!compact && <p className="text-center text-xs text-slate-500">Albo powiedz asystentowi: „poproś anna@firma.pl o termin spotkania w przyszłym tygodniu”.</p>}
      </section>
  );
  if (compact) return form;

  return (
    <div className="space-y-5">
      {form}

      <section className={`${card} space-y-4`} aria-label="Prośby i spotkania">
        <h2 className="text-lg font-medium">Prośby i spotkania</h2>
        {requests === null ? (
          <p className="text-sm text-slate-500">Wczytuję…</p>
        ) : !requests.length ? (
          <p className="text-sm text-slate-500">Jeszcze nic nie wysłano.</p>
        ) : (
          GROUPS.map((g) => {
            const items = requests.filter((m) => m.group === g.id);
            if (!items.length) return null;
            const hidden = g.id === "minione" && !showPast;
            return (
              <div key={g.id} className="space-y-2">
                <h3 className="flex items-center justify-between text-sm font-semibold uppercase tracking-wide text-slate-500">
                  <span>
                    {g.label} ({items.length})
                  </span>
                  {g.id === "minione" && (
                    <button onClick={() => setShowPast((v) => !v)} className="text-xs font-normal normal-case underline">
                      {showPast ? "Zwiń" : "Pokaż"}
                    </button>
                  )}
                </h3>
                {!hidden && items.map((m) => <Fragment key={m.id}>{renderItem(m)}</Fragment>)}
              </div>
            );
          })
        )}
      </section>

      {others.length > 0 && (
        <section className={`${card} space-y-3`} aria-label="Wspólny termin z podłączonym kontem">
          <h2 className="text-lg font-medium">Wspólny termin z bliskimi</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">Dla kont podłączonych do aplikacji (np. żony) od razu widać wspólne wolne okna. Liczą się tylko godziny zajętości.</p>
          <div className="flex flex-wrap gap-2">
            {others.map((o) => {
              const on = withOther.includes(o.alias);
              return (
                <button
                  key={o.alias}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setWithOther((p) => (on ? p.filter((x) => x !== o.alias) : [...p, o.alias]))}
                  className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${on ? "border-indigo-600 bg-indigo-50 dark:bg-indigo-950/60" : "border-slate-300 dark:border-slate-700"}`}
                >
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: o.color }} aria-hidden />
                  {o.label}
                </button>
              );
            })}
          </div>
          <button onClick={() => void findCommon()} disabled={busy || !withOther.length} className={`${btnSecondary} w-full`}>
            Pokaż wspólne wolne okna
          </button>
          {common && (
            <div className="flex flex-wrap gap-2">
              {!common.slots.length && <p className="text-sm text-slate-500">Brak wspólnych okien w tym zakresie.</p>}
              {common.slots.map((s) => (
                <button key={s.start} disabled={busy} onClick={() => void addCommon(s)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums dark:border-slate-700">
                  {dayName(s.start)} {hm(s.start)}–{hm(s.end)}
                </button>
              ))}
            </div>
          )}
          {confirmFor("common")}
        </section>
      )}
    </div>
  );
}
