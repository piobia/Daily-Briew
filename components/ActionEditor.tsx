"use client";
import { useEffect, useState } from "react";
import { getSession, send } from "@/lib/client/api";
import { ContactInput } from "./ContactInput";
import { btnPrimary, btnSecondary } from "./Ui";

export type EventDraft = {
  title: string;
  start: string;
  end: string;
  calendarId: string;
  accountId: string;
  location: string | null;
  guests: string[];
  description: string | null;
  recurring: boolean;
};
type Target = { alias: string; name: string; account: string; calendarId: string; accountId: string };

const input = "w-full rounded-xl border border-slate-300 bg-white/80 px-3 py-2.5 dark:border-slate-700 dark:bg-slate-950/40";

/** Data i godzina w strefie Europe/Warsaw (pola formularza). */
function warsaw(iso: string): { date: string; time: string } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * „Edytuj” na karcie propozycji wpisu: zmiana pól przed potwierdzeniem. Zapis tworzy nową
 * propozycję (serwer odrzuca starą), którą i tak trzeba potwierdzić przez „Tak”.
 */
export function ActionEditor<A>({
  id,
  draft,
  conversationId,
  onSaved,
  onCancel,
}: {
  id: string;
  draft: EventDraft;
  conversationId: string | null;
  onSaved: (action: A, conversationId: string) => void;
  onCancel: () => void;
}) {
  const s = warsaw(draft.start);
  const e = warsaw(draft.end);
  const [f, setF] = useState({
    title: draft.title,
    date: s.date,
    time: s.time,
    end: e.time,
    calendar: "",
    guests: draft.guests.join(", "),
    location: draft.location ?? "",
    description: draft.description ?? "",
  });
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    void getSession().then(async (sess) => {
      const r = await send<{ calendars?: Target[] }>("POST", "/api/calendar", sess?.csrfToken ?? "", { conversationId });
      if (off) return;
      const list = r.ok ? (r.data.calendars ?? []) : [];
      setTargets(list);
      const cur = list.find((t) => t.calendarId === draft.calendarId && t.accountId === draft.accountId);
      if (cur) setF((x) => (x.calendar ? x : { ...x, calendar: cur.alias }));
    });
    return () => {
      off = true;
    };
  }, [conversationId, draft.calendarId, draft.accountId]);

  async function save(ev: React.FormEvent) {
    ev.preventDefault();
    let minutes = minutesOf(f.end) - minutesOf(f.time);
    // Koniec po północy (np. 23:00–01:00).
    if (minutes <= 0) minutes += 24 * 60;
    if (minutes < 5) return setError("Koniec musi być po początku.");
    setBusy(true);
    setError(null);
    const guests = f.guests
      .split(/[,;\s]+/)
      .map((g) => g.trim())
      .filter(Boolean);
    const sess = await getSession();
    const r = await send<{ conversationId: string; action: A | null; note: string | null }>("POST", "/api/calendar", sess?.csrfToken ?? "", {
      conversationId,
      edit: {
        op: "create",
        title: f.title.trim(),
        date: f.date,
        time: f.time,
        minutes,
        ...(f.calendar ? { calendar: f.calendar } : {}),
        ...(f.location.trim() ? { location: f.location.trim() } : {}),
        ...(f.description.trim() ? { description: f.description.trim() } : {}),
        guests,
        replaces: id,
      },
    });
    setBusy(false);
    if (!r.ok || !r.data.action) return setError(r.ok ? (r.data.note ?? "Nie udało się.") : "Nie udało się zapisać zmian.");
    onSaved(r.data.action, r.data.conversationId);
  }

  return (
    <form onSubmit={save} className="mt-2 space-y-2 text-sm">
      <input className={input} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} aria-label="Tytuł" placeholder="Tytuł" maxLength={200} required />
      <div className="grid grid-cols-3 gap-2">
        <input type="date" className={input} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} aria-label="Dzień" required />
        <input type="time" className={input} value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} aria-label="Od" required />
        <input type="time" className={input} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} aria-label="Do" required />
      </div>
      <select className={input} value={f.calendar} onChange={(e) => setF({ ...f, calendar: e.target.value })} aria-label="Kalendarz" disabled={!targets}>
        {!targets && <option value="">Wczytuję kalendarze…</option>}
        {targets?.map((t) => (
          <option key={t.alias} value={t.alias}>
            {t.name} ({t.account})
          </option>
        ))}
      </select>
      <ContactInput multi value={f.guests} onChange={(v) => setF({ ...f, guests: v })} placeholder="Goście (e-mail albo imię, opcjonalnie)" label="Goście" className={input} />
      <input className={input} value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} aria-label="Miejsce" placeholder="Miejsce (opcjonalnie)" maxLength={300} />
      <textarea className={input} rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} aria-label="Opis" placeholder="Opis (opcjonalnie)" maxLength={2000} />
      {error && <p className="text-rose-700 dark:text-rose-400">{error}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button type="submit" disabled={busy || !f.title.trim()} className={btnPrimary}>
          {busy ? "Zapisuję…" : "Zapisz zmiany"}
        </button>
        <button type="button" onClick={onCancel} className={btnSecondary}>
          Anuluj
        </button>
      </div>
      <p className="text-xs text-slate-500">Po zapisie potwierdź wpis przyciskiem „Tak”.</p>
    </form>
  );
}
