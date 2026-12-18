"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { getJson, getSession, send } from "@/lib/client/api";
import { CALENDAR_CHANGED_EVENT } from "@/lib/client/speech";
import type { MailEventView } from "@/lib/meeting/mail-events";
import { zonedTime } from "@/lib/time";
import { btnPrimary, btnSecondary } from "./Ui";

/*
 * Sekcja „Z maili” w zakładce Zaproszenia: wydarzenia wyłuskane z maili.
 * Nic nie trafia do kalendarza samo: Dodaj do kalendarza, Zmień (nazwa, termin, kalendarz) albo Pomiń.
 */

type Account = { id: string; label: string; color: string };
type Data = { items: MailEventView[]; accounts: Account[] };
type Edit = { id: string; title: string; date: string; from: string; to: string; allDay: boolean; accountId: string };

const TZ = "Europe/Warsaw";
const hm = (iso: string) => new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const day = (iso: string) => new Date(iso).toLocaleDateString("pl-PL", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
const ymd = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
function when(it: MailEventView): string {
  if (!it.allDay) return `${day(it.start)}, ${hm(it.start)}–${hm(it.end)}`;
  const last = new Date(new Date(it.end).getTime() - 1).toISOString();
  return ymd(last) === ymd(it.start) ? `${day(it.start)}, cały dzień` : `${day(it.start)} – ${day(last)}`;
}
function toIso(date: string, time: string): string | null {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  if (!y || !m || !d || Number.isNaN(hh) || Number.isNaN(mm)) return null;
  return zonedTime(y, m, d, hh, mm).toISOString();
}

export function MailEvents({ onCount }: { onCount?: (n: number) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ id: string; text: string } | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const csrf = useRef("");

  const apply = useCallback(
    (r: { ok: boolean; data: Data }) => {
      if (r.ok) {
        setData(r.data);
        setFailed(false);
        onCount?.(r.data.items.length);
      } else setFailed(true);
    },
    [onCount],
  );
  const load = useCallback(() => getJson<Data>("/api/mail-events").then(apply), [apply]);

  useEffect(() => {
    getJson<Data>("/api/mail-events").then(apply);
  }, [apply]);

  async function token() {
    if (!csrf.current) csrf.current = (await getSession())?.csrfToken ?? "";
    return csrf.current;
  }

  async function scan() {
    setBusy("scan");
    setMsg(null);
    const r = await send<{ checked: number; found: number }>("POST", "/api/mail-events/scan", await token(), {});
    setBusy(null);
    if (!r.ok) return setMsg({ id: "scan", text: r.status === 429 ? "Za często. Spróbuj za chwilę." : "Nie udało się sprawdzić maili." });
    setMsg({ id: "scan", text: r.data.found ? `Znalazłem nowe wydarzenia: ${r.data.found}.` : r.data.checked ? "W nowych mailach nie ma nowych wydarzeń." : "Nie ma nowych maili do sprawdzenia." });
    await load();
  }

  async function op(id: string, body: unknown, okText: string) {
    setBusy(id);
    setMsg(null);
    const r = await send<{ note: string | null }>("POST", `/api/mail-events/${id}`, await token(), body);
    setBusy(null);
    if (!r.ok) return setMsg({ id, text: "Nie udało się. Spróbuj jeszcze raz." });
    if (r.data.note) return setMsg({ id, text: r.data.note });
    setEdit(null);
    setMsg({ id: "scan", text: okText });
    if (okText.startsWith("Dodano")) window.dispatchEvent(new CustomEvent(CALENDAR_CHANGED_EVENT));
    await load();
  }

  function startEdit(it: MailEventView) {
    setMsg(null);
    setEdit({ id: it.id, title: it.title, date: ymd(it.start), from: it.allDay ? "09:00" : hm(it.start), to: it.allDay ? "10:00" : hm(it.end), allDay: it.allDay, accountId: it.accountId });
  }

  function saveEdit() {
    if (!edit) return;
    if (edit.allDay) {
      const start = toIso(edit.date, "00:00");
      if (!start) return setMsg({ id: edit.id, text: "Podaj dzień." });
      return void op(edit.id, { op: "add", title: edit.title, start, end: start, allDay: true, accountId: edit.accountId }, "Dodano do kalendarza.");
    }
    const start = toIso(edit.date, edit.from);
    const end = toIso(edit.date, edit.to);
    if (!start || !end) return setMsg({ id: edit.id, text: "Podaj dzień i godziny." });
    void op(edit.id, { op: "add", title: edit.title, start, end, allDay: false, accountId: edit.accountId }, "Dodano do kalendarza.");
  }

  const label = (id: string) => data?.accounts.find((a) => a.id === id)?.label ?? "";
  const input = "h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-[15px] dark:border-slate-700 dark:bg-slate-950";

  return (
    <div className="space-y-3 border-t border-indigo-200/70 pt-4 dark:border-indigo-900/50">
      <div className="flex items-center justify-between gap-2 px-1">
        <div>
          <h3 className="font-semibold">Z maili</h3>
          <p className="text-[13px] text-slate-600 dark:text-slate-400">Wydarzenia znalezione w Twoich mailach. Ty decydujesz, co trafi do kalendarza.</p>
        </div>
        <button onClick={() => void scan()} disabled={busy !== null} className="h-11 shrink-0 rounded-xl border border-indigo-300 px-3 text-sm font-medium text-indigo-700 disabled:opacity-50 dark:border-indigo-800 dark:text-indigo-300">
          {busy === "scan" ? "Sprawdzam…" : "Sprawdź teraz"}
        </button>
      </div>
      {msg?.id === "scan" && <p className="px-1 text-sm text-slate-700 dark:text-slate-300">{msg.text}</p>}
      {failed && <p className="px-1 text-sm text-rose-700 dark:text-rose-400">Nie udało się wczytać wydarzeń z maili.</p>}
      {data && !data.items.length && (
        <p className="rounded-2xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500 dark:border-slate-700">Na razie nic. Nowe maile sprawdzam co godzinę.</p>
      )}
      <ul className="space-y-3">
        {data?.items.map((it) => (
          <li key={it.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-950">
            <div className="flex items-start justify-between gap-2">
              <p className="font-semibold leading-snug">{it.title}</p>
              <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-900 dark:bg-sky-900/40 dark:text-sky-100">z maila</span>
            </div>
            <p className="mt-1 text-[15px]">{when(it)}</p>
            {it.location && <p className="text-sm text-slate-600 dark:text-slate-400">📍 {it.location}</p>}
            <p className="mt-1 text-[13px] text-slate-500 dark:text-slate-400">
              od {it.from} · „{it.subject}”{label(it.accountId) ? ` · ${label(it.accountId)}` : ""}
            </p>
            {it.contact && (it.contact.email || it.contact.phone || it.contact.company) && (
              <div className="mt-2 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-900">
                <p className="font-medium">
                  {[it.contact.name, it.contact.company].filter(Boolean).join(" · ") || "Kontakt"}
                </p>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                  {it.contact.email && (
                    <a className="text-indigo-700 underline dark:text-indigo-300" href={`mailto:${it.contact.email}`}>
                      ✉ {it.contact.email}
                    </a>
                  )}
                  {it.contact.phone && (
                    <a className="text-indigo-700 underline dark:text-indigo-300" href={`tel:${it.contact.phone.replace(/[^\d+]/g, "")}`}>
                      ☎ {it.contact.phone}
                    </a>
                  )}
                </div>
              </div>
            )}
            {edit?.id === it.id ? (
              <div className="mt-3 space-y-2">
                <input className={input} value={edit.title} maxLength={120} onChange={(e) => setEdit({ ...edit, title: e.target.value })} aria-label="Nazwa" />
                <input className={input} type="date" value={edit.date} onChange={(e) => setEdit({ ...edit, date: e.target.value })} aria-label="Dzień" />
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={edit.allDay} onChange={(e) => setEdit({ ...edit, allDay: e.target.checked })} /> Cały dzień
                </label>
                {!edit.allDay && (
                  <div className="grid grid-cols-2 gap-2">
                    <input className={input} type="time" value={edit.from} onChange={(e) => setEdit({ ...edit, from: e.target.value })} aria-label="Od" />
                    <input className={input} type="time" value={edit.to} onChange={(e) => setEdit({ ...edit, to: e.target.value })} aria-label="Do" />
                  </div>
                )}
                {data.accounts.length > 1 && (
                  <select className={input} value={edit.accountId} onChange={(e) => setEdit({ ...edit, accountId: e.target.value })} aria-label="Kalendarz">
                    {data.accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        Kalendarz: {a.label}
                      </option>
                    ))}
                  </select>
                )}
                <div className="flex gap-2">
                  <button className={btnPrimary} disabled={busy !== null} onClick={saveEdit}>
                    Dodaj do kalendarza
                  </button>
                  <button className={btnSecondary} disabled={busy !== null} onClick={() => setEdit(null)}>
                    Anuluj
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                <button className={btnPrimary} disabled={busy !== null} onClick={() => void op(it.id, { op: "add" }, "Dodano do kalendarza.")}>
                  Dodaj do kalendarza
                </button>
                <button className={btnSecondary} disabled={busy !== null} onClick={() => startEdit(it)}>
                  Zmień
                </button>
                <button className={btnSecondary} disabled={busy !== null} onClick={() => void op(it.id, { op: "skip" }, "Pominięto.")}>
                  Pomiń
                </button>
              </div>
            )}
            {msg?.id === it.id && <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">{msg.text}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
