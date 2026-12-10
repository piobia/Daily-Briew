"use client";
import { useCallback, useEffect, useState } from "react";
import { getJson, getSession, send } from "@/lib/client/api";
import { CONVERSATION_EVENT, CONVERSATION_KEY } from "@/lib/client/speech";
import { btnPrimary, btnSecondary, card } from "./Ui";

type Slot = { start: string; end: string };
type Person = { name: string; ok: boolean; problem?: string };
type Other = { alias: string; label: string; color: string };
type SlotsResponse = { slots: Slot[]; people: Person[]; others: Other[]; error?: string };
type ActionView = { id: string; summary: string; warning: string | null; confirmationsGiven: number; result: string | null };
type ActionResponse = { action: ActionView | null; note: string | null };
type ConfirmResponse = { state: "needs-second" | "done" | "failed"; action: ActionView };
type Request = {
  id: string;
  inviteeEmail: string;
  title: string;
  minutes: number;
  status: "sent" | "answered" | "booked";
  picked: Slot[];
  inviteeNote: string | null;
  booked: Slot | null;
  expired: boolean;
};

const TZ = "Europe/Warsaw";
const DURATIONS = [15, 30, 45, 60, 90, 120];
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
const STATUS: Record<Request["status"], string> = { sent: "czeka na odpowiedź", answered: "odpowiedź: wybierz termin", booked: "umówione" };

const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const hm = (iso: string) => new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const dayName = (iso: string) => new Date(iso).toLocaleDateString("pl-PL", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
const input = "w-full rounded-xl border border-slate-300 bg-white/80 px-3 py-2.5 dark:border-slate-700 dark:bg-slate-950/40";

/** Karta potwierdzenia akcji (wysyłka zaproszenia, umówienie terminu, wpis w kalendarzu). */
function Confirm({ action, busy, onConfirm, onCancel }: { action: ActionView; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="space-y-2 rounded-2xl border-2 border-indigo-400 p-4 dark:border-indigo-700" aria-live="polite">
      <p className="font-medium">{action.summary}</p>
      {action.warning && <p className="text-sm text-slate-600 dark:text-slate-400">{action.warning}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button disabled={busy} onClick={onConfirm} className={btnPrimary}>
          Potwierdź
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
export function MeetingPlanner() {
  const [email, setEmail] = useState("");
  const [title, setTitle] = useState("Spotkanie");
  const [minutes, setMinutes] = useState(60);
  const [days, setDays] = useState(7);
  const [dayStart, setDayStart] = useState("09:00");
  const [dayEnd, setDayEnd] = useState("17:00");
  const [requests, setRequests] = useState<Request[] | null>(null);
  const [others, setOthers] = useState<Other[]>([]);
  const [action, setAction] = useState<{ view: ActionView; where: string } | null>(null);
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

  const loadRequests = useCallback(() => getJson<{ items: Request[] }>("/api/meetings").then((r) => setRequests(r.ok ? r.data.items : [])), []);

  useEffect(() => {
    getJson<{ items: Request[] }>("/api/meetings").then((r) => setRequests(r.ok ? r.data.items : []));
    getSession()
      .then((s) => {
        const t = s?.csrfToken ?? "";
        setCsrf(t);
        return send<SlotsResponse>("POST", "/api/meeting-slots", t, {});
      })
      .then((r) => r.ok && setOthers(r.data.others));
  }, []);

  function range() {
    const now = new Date();
    return { from: ymd(now), to: ymd(new Date(now.getTime() + (days - 1) * 86400_000)), dayStart, dayEnd };
  }

  async function invite() {
    setBusy(true);
    setNote(null);
    setAction(null);
    const r = await send<ActionResponse>("POST", "/api/meetings", await token(), { email: email.trim(), title: title.trim() || "Spotkanie", minutes, ...range() });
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
    setAction(null);
    setNote(r.ok ? (r.data.state === "done" ? `✓ ${r.data.action.result}` : (r.data.action.result ?? "Nie udało się.")) : "Nie udało się potwierdzić.");
    if (r.ok && r.data.state === "done") {
      setEmail("");
      void loadRequests();
    }
  }

  async function cancel(a: ActionView) {
    setAction(null);
    await send("POST", `/api/actions/${a.id}/reject`, await token());
  }

  async function remove(m: Request) {
    await send("DELETE", `/api/meetings/${m.id}`, await token());
    void loadRequests();
  }

  async function findCommon() {
    setBusy(true);
    setNote(null);
    const r = await send<SlotsResponse>("POST", "/api/meeting-slots", await token(), { find: { with: withOther, durationMinutes: minutes, ...range() } });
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
    action?.where === where && <Confirm action={action.view} busy={busy} onConfirm={() => void confirm(action.view)} onCancel={() => void cancel(action.view)} />;

  return (
    <div className="space-y-5">
      <section className={`${card} space-y-4`} aria-label="Umów spotkanie">
        <div>
          <h2 className="text-lg font-medium">Umów spotkanie</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Wpisz adres. Ta osoba dostanie mail z linkiem, zaznaczy pasujące godziny spośród Twoich wolnych okien i odeśle. Nie zobaczy, co masz w kalendarzu.
          </p>
        </div>
        <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="adres e-mail, np. anna@firma.pl" aria-label="Adres e-mail" inputMode="email" autoComplete="email" className={input} />
        <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="Temat spotkania" aria-label="Temat" className={input} />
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
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} className={`${input} mt-1`}>
              {[3, 7, 14].map((d) => (
                <option key={d} value={d}>
                  {d} dni
                </option>
              ))}
            </select>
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
        {confirmFor("invite") || (
          <button onClick={() => void invite()} disabled={busy || !emailOk} className={`${btnPrimary} w-full py-3`}>
            {busy ? "Przygotowuję…" : "Przygotuj zaproszenie"}
          </button>
        )}
        <p className="text-center text-xs text-slate-500">Albo powiedz asystentowi: „poproś anna@firma.pl o termin spotkania w przyszłym tygodniu”.</p>
        {note && <p className="rounded-xl bg-slate-100 p-3 text-sm dark:bg-slate-800">{note}</p>}
      </section>

      <section className={`${card} space-y-3`} aria-label="Wysłane prośby">
        <h2 className="text-lg font-medium">Wysłane prośby</h2>
        {requests === null ? (
          <p className="text-sm text-slate-500">Wczytuję…</p>
        ) : !requests.length ? (
          <p className="text-sm text-slate-500">Jeszcze nic nie wysłano.</p>
        ) : (
          requests.map((m) => (
            <div key={m.id} className="space-y-2 rounded-2xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{m.title}</p>
                  <p className="truncate text-sm text-slate-500">{m.inviteeEmail}</p>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${m.status === "answered" ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100" : m.status === "booked" ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100" : "bg-slate-100 dark:bg-slate-800"}`}>
                  {m.expired && m.status !== "booked" ? "wygasło" : STATUS[m.status]}
                </span>
              </div>
              {m.booked && <p className="text-sm">✓ {dayName(m.booked.start)}, {hm(m.booked.start)}–{hm(m.booked.end)}</p>}
              {m.inviteeNote && <p className="rounded-xl bg-slate-50 p-2 text-sm dark:bg-slate-800/60">„{m.inviteeNote}”</p>}
              {m.status === "answered" && !m.expired && (
                <div className="flex flex-wrap gap-2">
                  {m.picked.map((s) => (
                    <button key={s.start} disabled={busy} onClick={() => void book(m, s)} className="rounded-xl border border-indigo-400 px-3 py-2 text-sm tabular-nums dark:border-indigo-700">
                      {dayName(s.start)} {hm(s.start)}
                    </button>
                  ))}
                </div>
              )}
              {confirmFor(m.id)}
              {m.status !== "answered" && (
                <button onClick={() => void remove(m)} className="text-xs text-slate-500 underline">
                  {m.status === "sent" ? "Odwołaj prośbę (link przestanie działać)" : "Usuń z listy"}
                </button>
              )}
            </div>
          ))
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
