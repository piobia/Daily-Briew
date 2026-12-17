"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ContactInput } from "./ContactInput";
import { MeetingPlanner } from "./MeetingPlanner";
import { getSession, send } from "@/lib/client/api";
import { CALENDAR_CHANGED_EVENT, CONVERSATION_EVENT, CONVERSATION_KEY, FOCUS_EVENT, TALK_EVENT } from "@/lib/client/speech";
import { btnPrimary, btnSecondary, card } from "./Ui";

type Item = { ref: string; title: string; start: string; end: string; allDay: boolean; location: string | null; account: string; color: string; recurring?: boolean };
type Target = { alias: string; name: string; account: string; color: string };
type ActionView = { id: string; summary: string; warning: string | null; destructive: boolean; confirmationsGiven: number; status: string; result: string | null };
type CalendarResponse = { conversationId: string; events?: Item[]; calendars?: Target[]; action: ActionView | null; note: string | null };
type ConfirmResponse = { state: "needs-second" | "done" | "failed"; question?: string; action: ActionView; error?: string };

const TZ = "Europe/Warsaw";
const DURATIONS = [15, 30, 45, 60, 90, 120, 180];

/** Data i godzina w strefie Warszawy: "RRRR-MM-DD" i "GG:MM". */
function local(iso: string | Date) {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const time = new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  return { date, time };
}

function dayLabel(date: string, today: string, tomorrow: string) {
  if (date === today) return "Dziś";
  if (date === tomorrow) return "Jutro";
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("pl-PL", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });
}

function readConversation(): string | null {
  try {
    return sessionStorage.getItem(CONVERSATION_KEY);
  } catch {
    return null;
  }
}

function saveConversation(id: string) {
  try {
    sessionStorage.setItem(CONVERSATION_KEY, id);
  } catch {
    // tryb prywatny
  }
  window.dispatchEvent(new CustomEvent(CONVERSATION_EVENT, { detail: id }));
}

type Draft = { title: string; date: string; time: string; minutes: number; calendar: string; location: string; guests: string; description?: string };
/** „anna@firma.pl, jan@firma.pl” → lista adresów. */
const guestsOf = (s: string) => s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);

/**
 * Kalendarz na ekranie „Mój dzień”: dziś (albo, po „Więcej dni”, 14 dni), zmiana i usuwanie,
 * a pod spodem duży przycisk „Nowe spotkanie”, który otwiera okno dodawania. Każda zmiana to propozycja,
 * którą potwierdzasz dotknięciem (usunięcie: dwa razy). Asystent widzi otwarte wydarzenie,
 * więc można też powiedzieć „przesuń to na jutro na dziesiątą”.
 */
export function CalendarTab() {
  /** Pokazujemy wszystkie 14 dni (domyślnie tylko dziś). */
  const [all, setAll] = useState(false);
  /** Okno „Nowe spotkanie”: „Znam termin” (wpis do kalendarza) albo „Zapytaj o termin” (prośba mailem). */
  const [kind, setKind] = useState<"self" | "ask">("self");
  const [items, setItems] = useState<Item[] | null>(null);
  const [targets, setTargets] = useState<Target[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [adding, setAdding] = useState<Draft | null>(null);
  const [action, setAction] = useState<ActionView | null>(null);
  const [question, setQuestion] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Usuwanie wydarzenia cyklicznego: wydarzenie, dla którego pokazujemy wybór zakresu. */
  const [scopeFor, setScopeFor] = useState<string | null>(null);
  /** Chwila ostatniego wczytania: od niej liczymy „Dziś” i „Jutro”. */
  const [clock, setClock] = useState(0);
  const csrf = useRef("");

  const call = useCallback(async (edit?: unknown) => {
    if (!csrf.current) csrf.current = (await getSession())?.csrfToken ?? "";
    const r = await send<CalendarResponse>("POST", "/api/calendar", csrf.current, { conversationId: readConversation(), edit });
    if (r.ok) saveConversation(r.data.conversationId);
    return r;
  }, []);

  const apply = useCallback((r: { ok: boolean; data: CalendarResponse }) => {
    if (!r.ok) return setNote("Nie udało się pobrać kalendarza.");
    setClock(Date.now());
    setItems(r.data.events ?? []);
    setTargets(r.data.calendars ?? []);
  }, []);
  const load = useCallback(() => call().then(apply), [call, apply]);

  useEffect(() => {
    call().then(apply);
    const onChanged = () => void call().then(apply);
    window.addEventListener(CALENDAR_CHANGED_EVENT, onChanged);
    return () => {
      window.removeEventListener(CALENDAR_CHANGED_EVENT, onChanged);
      window.dispatchEvent(new CustomEvent(FOCUS_EVENT, { detail: null }));
    };
  }, [call, apply]);

  function toggle(it: Item) {
    const next = open === it.ref ? null : it.ref;
    setOpen(next);
    setAdding(null);
    setNote(null);
    window.dispatchEvent(new CustomEvent(FOCUS_EVENT, { detail: next }));
    if (!next) return setDraft(null);
    const s = local(it.start);
    const minutes = Math.round((new Date(it.end).getTime() - new Date(it.start).getTime()) / 60_000);
    setDraft({ title: it.title, date: s.date, time: s.time, minutes, calendar: "", location: it.location ?? "", guests: "" });
  }

  function startAdding() {
    const now = new Date(Date.now() + 3600_000);
    now.setMinutes(0, 0, 0);
    const s = local(now);
    setOpen(null);
    setDraft(null);
    setNote(null);
    window.dispatchEvent(new CustomEvent(FOCUS_EVENT, { detail: null }));
    setAction(null);
    setQuestion(null);
    setKind("self");
    setAdding({ title: "", date: s.date, time: s.time, minutes: 60, calendar: targets[0]?.alias ?? "", location: "", guests: "", description: "" });
  }

  function closeAdding() {
    if (action) void cancel(action);
    setAdding(null);
    setNote(null);
  }

  async function propose(edit: Record<string, unknown>) {
    setScopeFor(null);
    setBusy(true);
    setNote(null);
    setQuestion(null);
    const r = await call(edit);
    setBusy(false);
    if (!r.ok) return setNote("Nie udało się. Spróbuj jeszcze raz.");
    if (r.data.note) return setNote(r.data.note);
    setAction(r.data.action);
  }

  function saveChange(it: Item) {
    if (!draft) return;
    const s = local(it.start);
    const minutes = Math.round((new Date(it.end).getTime() - new Date(it.start).getTime()) / 60_000);
    const edit: Record<string, unknown> = { op: "update", ref: it.ref };
    if (draft.title.trim() && draft.title.trim() !== it.title) edit.title = draft.title.trim();
    if (!it.allDay && draft.date !== s.date) edit.date = draft.date;
    if (!it.allDay && draft.time !== s.time) edit.time = draft.time;
    if (!it.allDay && draft.minutes !== minutes) edit.minutes = draft.minutes;
    if (guestsOf(draft.guests).length) edit.addGuests = guestsOf(draft.guests);
    if (Object.keys(edit).length === 2) return setNote("Nic się nie zmieniło.");
    void propose(edit);
  }

  async function confirm(a: ActionView) {
    setBusy(true);
    const r = await send<ConfirmResponse>("POST", `/api/actions/${a.id}/confirm`, csrf.current, { step: a.confirmationsGiven });
    setBusy(false);
    if (!r.ok) {
      setAction(null);
      return setNote(r.data.error === "expired" ? "Minęło 5 minut. Spróbuj jeszcze raz." : "Nie udało się potwierdzić.");
    }
    if (r.data.state === "needs-second") {
      setAction(r.data.action);
      return setQuestion(r.data.question ?? "Na pewno usunąć?");
    }
    setAction(null);
    setQuestion(null);
    setNote(r.data.state === "done" ? `✓ ${r.data.action.result ?? "Zrobione."}` : (r.data.action.result ?? "Nie udało się."));
    if (r.data.state === "done") {
      setOpen(null);
      setDraft(null);
      setAdding(null);
      window.dispatchEvent(new CustomEvent(FOCUS_EVENT, { detail: null }));
      void load();
    }
  }

  async function cancel(a: ActionView) {
    setAction(null);
    setQuestion(null);
    await send("POST", `/api/actions/${a.id}/reject`, csrf.current);
  }

  const today = local(new Date(clock)).date;
  const tomorrow = local(new Date(clock + 86400_000)).date;
  const groups: [string, Item[]][] = [];
  for (const it of items ?? []) {
    const d = local(it.start).date < today ? today : local(it.start).date;
    const g = groups.at(-1);
    if (g && g[0] === d) g[1].push(it);
    else groups.push([d, [it]]);
  }
  /** Bez „Więcej dni” tylko dziś, a pod spodem jedno zdanie o jutrze. */
  const shown = all ? groups : groups.filter(([d]) => d === today);
  const tomorrowList = groups.find(([d]) => d === tomorrow)?.[1] ?? [];
  const tomorrowLine = !tomorrowList.length
    ? "Jutro nic w kalendarzu."
    : `Jutro: ${tomorrowList.length} ${tomorrowList.length === 1 ? "wydarzenie" : tomorrowList.length < 5 ? "wydarzenia" : "wydarzeń"}${tomorrowList[0].allDay ? "" : `, pierwsze o ${local(tomorrowList[0].start).time}`}.`;
  const input = "w-full rounded-xl border border-slate-300 bg-white/80 px-3 py-2.5 dark:border-slate-700 dark:bg-slate-950/40";

  const actionCard = action && (
    <div className={`rounded-2xl border-2 p-4 ${action.destructive ? "border-rose-400 dark:border-rose-700" : "border-indigo-400 dark:border-indigo-700"}`} aria-live="polite">
      <p className="font-medium">{action.summary}</p>
      {action.warning && <p className="mt-1 text-sm text-amber-700 dark:text-amber-400">{action.warning}</p>}
      {question && <p className="mt-2 font-semibold text-rose-700 dark:text-rose-400">{question}</p>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button disabled={busy} onClick={() => void confirm(action)} className={`rounded-xl py-3 font-medium text-white disabled:opacity-50 ${action.destructive ? "bg-rose-600" : "bg-indigo-700"}`}>
          {action.destructive ? (question ? "Tak, usuń" : "Usuń") : "Potwierdź"}
        </button>
        <button disabled={busy} onClick={() => void cancel(action)} className={btnSecondary}>
          Anuluj
        </button>
      </div>
    </div>
  );

  return (
    <>
    <section className={`${card} space-y-4`} aria-label="Kalendarz">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-medium">{all ? "Kalendarz" : "Dziś"}</h2>
        <div className="flex items-center gap-1">
          <button onClick={() => void load()} className="grid h-10 w-10 place-items-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Odśwież">
            ↻
          </button>
          <button onClick={() => setAll(!all)} aria-expanded={all} className="rounded-full px-3 py-2 text-sm font-medium text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950">
            {all ? "Tylko dziś" : "Więcej dni ›"}
          </button>
        </div>
      </div>

      {note && !adding && <p className="rounded-xl bg-slate-100 p-3 text-sm dark:bg-slate-800">{note}</p>}
      {!open && !adding && actionCard}

      {items === null ? (
        <p className="text-sm text-slate-500">Wczytuję…</p>
      ) : !items.length ? (
        <p className="text-sm text-slate-500">Brak wydarzeń w najbliższych dwóch tygodniach.</p>
      ) : !all && !shown.length ? (
        <p className="text-sm text-slate-500">Dziś nic w kalendarzu. {tomorrowLine}</p>
      ) : (
        <div className="space-y-4">
          {shown.map(([date, list]) => (
            <div key={date}>
              {all && <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">{dayLabel(date, today, tomorrow)}</p>}
              <ul className="space-y-1.5">
                {list.map((it) => (
                  <li key={it.ref} className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800">
                    <button onClick={() => toggle(it)} aria-expanded={open === it.ref} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <span className="h-9 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: it.color }} aria-hidden />
                      <span className="w-24 shrink-0 text-sm tabular-nums text-slate-600 dark:text-slate-400">{it.allDay ? "cały dzień" : `${local(it.start).time}–${local(it.end).time}`}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">
                          {it.recurring && (
                            <span className="mr-1 text-slate-400" title="Wydarzenie cykliczne" aria-label="cykliczne">
                              ↻
                            </span>
                          )}
                          {it.title}
                        </span>
                        <span className="block truncate text-xs text-slate-500">
                          {it.account}
                          {it.location ? ` · ${it.location}` : ""}
                        </span>
                      </span>
                    </button>
                    {open === it.ref && draft && (
                      <div className="space-y-3 border-t border-slate-200 p-3 dark:border-slate-800">
                        <input maxLength={200} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} aria-label="Tytuł" className={input} />
                        {!it.allDay && (
                          <div className="grid grid-cols-3 gap-2">
                            <input type="date" value={draft.date} min={today} onChange={(e) => setDraft({ ...draft, date: e.target.value })} aria-label="Dzień" className={`${input} col-span-2`} />
                            <input type="time" value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} aria-label="Godzina" className={input} />
                            <select value={draft.minutes} onChange={(e) => setDraft({ ...draft, minutes: Number(e.target.value) })} aria-label="Długość" className={`${input} col-span-3`}>
                              {[...new Set([...DURATIONS, draft.minutes])].sort((a, b) => a - b).map((m) => (
                                <option key={m} value={m}>
                                  Długość: {m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        <ContactInput multi value={draft.guests} onChange={(v) => setDraft({ ...draft, guests: v })} placeholder="Zaproś (e-mail albo imię)" label="Zaproś gości" className={input} />
                        <p className="text-xs text-slate-500">🎙 Asystent wie, że masz otwarte to wydarzenie: powiedz np. „przesuń to na piątek”.</p>
                        {actionCard}
                        {!action && scopeFor === it.ref && (
                          <div className="space-y-2 rounded-xl bg-rose-50 p-3 dark:bg-rose-950/30">
                            <p className="text-sm font-medium">To wydarzenie cykliczne. Co usunąć?</p>
                            <div className="grid gap-2">
                              <button disabled={busy} onClick={() => void propose({ op: "delete", ref: it.ref, scope: "one" })} className={btnSecondary}>
                                Tylko to wystąpienie
                              </button>
                              <button disabled={busy} onClick={() => void propose({ op: "delete", ref: it.ref, scope: "following" })} className={btnSecondary}>
                                To i następne
                              </button>
                              <button disabled={busy} onClick={() => void propose({ op: "delete", ref: it.ref, scope: "all" })} className={btnSecondary}>
                                Całą serię
                              </button>
                              <button disabled={busy} onClick={() => setScopeFor(null)} className="py-1 text-sm text-slate-500">
                                Anuluj
                              </button>
                            </div>
                          </div>
                        )}
                        {!action && scopeFor !== it.ref && (
                          <div className="grid grid-cols-2 gap-2">
                            <button disabled={busy} onClick={() => saveChange(it)} className={btnPrimary}>
                              Zapisz zmianę
                            </button>
                            <button disabled={busy} onClick={() => (it.recurring ? setScopeFor(it.ref) : void propose({ op: "delete", ref: it.ref }))} className="rounded-xl border border-rose-300 px-4 py-2.5 text-rose-700 disabled:opacity-50 dark:border-rose-800 dark:text-rose-400">
                              Usuń
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {!all && <p className="text-sm text-slate-500">{tomorrowLine}</p>}
        </div>
      )}
    </section>
    <button onClick={startAdding} className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-indigo-700 text-lg font-semibold text-white shadow-lg shadow-indigo-600/20 transition hover:bg-indigo-800 active:scale-[0.99]">
      <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
        <path d="M12 5v14M5 12h14" />
      </svg>
      Nowe spotkanie
    </button>
      {adding && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-slate-950/60 backdrop-blur-sm sm:items-center" onClick={(e) => e.target === e.currentTarget && closeAdding()}>
          <div role="dialog" aria-modal="true" aria-label="Nowe spotkanie" className="max-h-[92dvh] w-full max-w-xl space-y-4 overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-semibold">Nowe spotkanie</h2>
              <button type="button" onClick={closeAdding} aria-label="Zamknij" className="grid h-11 w-11 place-items-center rounded-full text-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
                ✕
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                closeAdding();
                window.dispatchEvent(new Event(TALK_EVENT));
              }}
              className="flex w-full items-center gap-3 rounded-2xl border border-indigo-200 bg-indigo-50 p-3 text-left dark:border-indigo-900 dark:bg-indigo-950/50"
            >
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-indigo-600 text-white" aria-hidden>
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="9" y="2.5" width="6" height="12" rx="3" />
                  <path d="M5 11a7 7 0 0 0 14 0M12 18v3.5" />
                </svg>
              </span>
              <span>
                <span className="block font-medium">Powiedz, a ja wypełnię</span>
                <span className="block text-sm text-slate-500">„Jutro o 15 z Kowalskim w biurze, godzinę”</span>
              </span>
            </button>
            <div role="group" aria-label="Rodzaj spotkania" className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1 text-sm font-medium dark:bg-slate-800">
              {(["self", "ask"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={kind === k}
                  onClick={() => setKind(k)}
                  className={`rounded-xl py-2.5 text-center transition ${kind === k ? "bg-indigo-700 text-white" : "text-slate-600 dark:text-slate-300"}`}
                >
                  {k === "self" ? "Znam termin" : "Zapytaj o termin"}
                </button>
              ))}
            </div>
            {kind === "ask" ? (
              <>
                <MeetingPlanner compact sharedTitle={adding.title} onTitleChange={(t) => setAdding({ ...adding, title: t })} />
                <Link href="/?widok=spotkanie" onClick={closeAdding} className="block text-center text-sm font-medium text-indigo-700 dark:text-indigo-300">
                  Wysłane prośby i odpowiedzi ›
                </Link>
              </>
            ) : (
              <>
            {note && <p className="rounded-xl bg-slate-100 p-3 text-sm dark:bg-slate-800">{note}</p>}
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void propose({ op: "create", title: adding.title, date: adding.date, time: adding.time, minutes: adding.minutes, calendar: adding.calendar || undefined, location: adding.location || undefined, description: adding.description?.trim() || undefined, ...(guestsOf(adding.guests).length ? { guests: guestsOf(adding.guests) } : {}) });
              }}
            >
              <input required maxLength={200} value={adding.title} onChange={(e) => setAdding({ ...adding, title: e.target.value })} placeholder="Tytuł" aria-label="Tytuł" className={input} />
              <div className="grid grid-cols-3 gap-2">
                <input type="date" required value={adding.date} min={today} onChange={(e) => setAdding({ ...adding, date: e.target.value })} aria-label="Dzień" className={`${input} col-span-2`} />
                <input type="time" required value={adding.time} onChange={(e) => setAdding({ ...adding, time: e.target.value })} aria-label="Godzina" className={input} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select value={adding.minutes} onChange={(e) => setAdding({ ...adding, minutes: Number(e.target.value) })} aria-label="Długość" className={input}>
                  {DURATIONS.map((m) => (
                    <option key={m} value={m}>
                      {m < 60 ? `${m} min` : `${m / 60} h`.replace(".5", ",5")}
                    </option>
                  ))}
                </select>
                <select value={adding.calendar} onChange={(e) => setAdding({ ...adding, calendar: e.target.value })} aria-label="Kalendarz" className={input}>
                  {targets.map((t) => (
                    <option key={t.alias} value={t.alias}>
                      {t.name} ({t.account})
                    </option>
                  ))}
                </select>
              </div>
              <input maxLength={300} value={adding.location} onChange={(e) => setAdding({ ...adding, location: e.target.value })} placeholder="Miejsce (opcjonalnie)" aria-label="Miejsce" className={input} />
              <ContactInput multi value={adding.guests} onChange={(v) => setAdding({ ...adding, guests: v })} placeholder="Zaproś (e-mail albo imię, opcjonalnie)" label="Zaproś gości" className={input} />
              {guestsOf(adding.guests).length > 0 && <p className="text-xs text-slate-500">Google wyśle zaproszenie po Twoim potwierdzeniu.</p>}
              <textarea maxLength={2000} rows={3} value={adding.description ?? ""} onChange={(e) => setAdding({ ...adding, description: e.target.value })} placeholder="Szczegóły i agenda (opcjonalnie)" aria-label="Szczegóły i agenda" className={`${input} resize-none`} />
              {!action && (
                <button type="submit" disabled={busy || !adding.title.trim()} className={`${btnPrimary} w-full py-3.5 text-lg`}>
                  Dodaj do kalendarza
                </button>
              )}
            </form>

            {actionCard}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
