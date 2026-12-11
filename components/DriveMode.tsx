"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getJson, getSession, send } from "@/lib/client/api";
import { listenOnce, NOTES_CHANGED_EVENT, REVIEW_EVENT, STOP_EVENT, speak, speechRate, stopSpeaking, type Capture } from "@/lib/client/speech";
import { speakNotes } from "@/lib/speak-pl";
import { CommandBar } from "./CommandBar";

type BriefItem = { id: string; createdAt: string; status: string };
type TodayItem = { title: string; start: string; end: string; allDay: boolean; account: string; color: string; now: boolean };
type Note = { id: string; text: string; done: boolean };
type Panel = { kind: "calendar"; items: TodayItem[] | null } | { kind: "notes"; items: Note[] | null };

const time = (iso: string) => new Date(iso).toLocaleTimeString("pl-PL", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit" });
const NOTE_LISTEN_MS = 30_000;

type BriefDetail = { brief?: { id: string; audio: { status: string; parts: unknown[] } | null; content: { headline: string } | null } };

/** Ekran nie gaśnie, dopóki ekran jazdy jest otwarty (po powrocie do aplikacji blokada wraca). */
function useWakeLock() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let alive = true;
    async function acquire() {
      if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return;
      try {
        lock = await navigator.wakeLock.request("screen");
        if (!alive) return void lock.release();
        setOn(true);
        lock.addEventListener("release", () => setOn(false));
      } catch {
        setOn(false);
      }
    }
    const onVisible = () => void acquire();
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release();
    };
  }, []);
  return on;
}

/**
 * Tryb jazdy: wszystko pod kciukiem na jednym ekranie. Duże „Mów” (rozmowa z asystentem),
 * „Brief” (ostatnie nagranie), „Maile” (przegląd na karcie) i „Stop”, który ucina wszystko.
 */
export function DriveMode() {
  const awake = useWakeLock();
  const [brief, setBrief] = useState<{ index: number; count: number; headline: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** Panel „Kalendarz” (reszta dnia) albo „Notatki” (do zrobienia) nad przyciskami. */
  const [panel, setPanel] = useState<Panel | null>(null);
  const [listening, setListening] = useState(false);
  const noteCapture = useRef<Capture | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const csrf = useRef("");
  /** Rośnie przy każdym „Stop” i nowym briefie: stare odtwarzanie kończy się po cichu. */
  const run = useRef(0);

  useEffect(() => {
    getSession().then((s) => (csrf.current = s?.csrfToken ?? ""));
    const r = run;
    const a = audio;
    return () => {
      r.current++;
      a.current?.pause();
      window.dispatchEvent(new Event(STOP_EVENT));
    };
  }, []);

  function stopBrief() {
    run.current++;
    audio.current?.pause();
    setBrief(null);
  }

  function stopAll() {
    stopBrief();
    stopSpeaking();
    noteCapture.current?.stop();
    setNote(null);
    window.dispatchEvent(new Event(STOP_EVENT));
  }

  async function playBrief() {
    if (brief) return stopBrief();
    stopAll();
    const at = run.current;
    setNote("Szukam ostatniego briefu…");
    const list = await getJson<{ items: BriefItem[] }>("/api/briefs");
    const last = list.ok ? list.data.items.find((b) => b.status === "done") : undefined;
    const detail = last ? await getJson<BriefDetail>(`/api/briefs/${last.id}`) : null;
    if (at !== run.current) return;
    const b = detail?.ok ? detail.data.brief : undefined;
    if (!b || b.audio?.status !== "ready" || !b.audio.parts.length) {
      const say = last ? "Ostatni brief nie ma nagrania." : "Nie ma jeszcze żadnego briefu.";
      setNote(say);
      await speak(say, csrf.current);
      return;
    }
    setNote(null);
    const count = b.audio.parts.length;
    const headline = b.content?.headline ?? "Brief";
    audio.current ??= new Audio();
    const el = audio.current;
    const part = (index: number) => {
      if (at !== run.current) return;
      if (index >= count) return setBrief(null);
      setBrief({ index, count, headline });
      el.src = `/api/briefs/${b.id}/audio/${index}`;
      el.playbackRate = speechRate();
      el.onended = () => part(index + 1);
      el.onerror = () => part(index + 1);
      el.play().catch(() => setNote("Dotknij „Brief” jeszcze raz, żeby odtworzyć."));
    };
    part(0);
  }

  function mails() {
    stopBrief();
    stopSpeaking();
    setNote(null);
    setPanel(null);
    window.dispatchEvent(new Event(REVIEW_EVENT));
  }

  /** Ucisza wszystko inne (brief, asystenta) przed panelem kalendarza albo notatek. */
  function quiet() {
    stopBrief();
    stopSpeaking();
    noteCapture.current?.stop();
    setNote(null);
    window.dispatchEvent(new Event(STOP_EVENT));
  }

  async function showCalendar() {
    if (panel?.kind === "calendar") return (stopSpeaking(), setPanel(null));
    quiet();
    setPanel({ kind: "calendar", items: null });
    const r = await getJson<{ items: TodayItem[]; spoken: string }>("/api/today");
    if (!r.ok) {
      setPanel(null);
      setNote("Nie udało się pobrać kalendarza.");
      return void speak("Nie udało się pobrać kalendarza.", csrf.current);
    }
    setPanel({ kind: "calendar", items: r.data.items });
    await speak(r.data.spoken, csrf.current);
  }

  async function loadNotes(): Promise<Note[] | null> {
    const r = await getJson<{ items: Note[] }>("/api/notes");
    return r.ok ? r.data.items.filter((n) => !n.done) : null;
  }

  async function showNotes() {
    if (panel?.kind === "notes") return (stopSpeaking(), setPanel(null));
    quiet();
    setPanel({ kind: "notes", items: null });
    const open = await loadNotes();
    if (!open) {
      setPanel(null);
      setNote("Nie udało się pobrać notatek.");
      return void speak("Nie udało się pobrać notatek.", csrf.current);
    }
    setPanel({ kind: "notes", items: open });
    await speak(speakNotes(open), csrf.current);
  }

  /** Odhaczenie (i przywrócenie) dużym polem. Punkt zostaje na liście przekreślony do następnego otwarcia. */
  async function toggleNote(n: Note) {
    const done = !n.done;
    setPanel((p) => (p?.kind === "notes" ? { ...p, items: p.items?.map((x) => (x.id === n.id ? { ...x, done } : x)) ?? null } : p));
    const r = await send("PATCH", `/api/notes/${n.id}`, csrf.current, { done });
    if (!r.ok) setNote("Nie udało się zapisać.");
    window.dispatchEvent(new Event(NOTES_CHANGED_EVENT));
  }

  /** Odhaczone znikają z listy do archiwum (można je przywrócić w zakładce Notatki). */
  async function archiveChecked() {
    setPanel((p) => (p?.kind === "notes" ? { ...p, items: p.items?.filter((n) => !n.done) ?? null } : p));
    const r = await send<{ count?: number }>("POST", "/api/notes/archiwizuj", csrf.current);
    window.dispatchEvent(new Event(NOTES_CHANGED_EVENT));
    await speak(r.ok ? "Odhaczone są w archiwum." : "Nie udało się przenieść do archiwum.", csrf.current);
  }

  /** „Dodaj notatkę”: jedno wysłuchanie i zapis od razu, bez modelu (szybko). Drugie dotknięcie kończy słuchanie. */
  async function addNoteByVoice() {
    if (noteCapture.current) return noteCapture.current.stop();
    stopBrief();
    stopSpeaking();
    window.dispatchEvent(new Event(STOP_EVENT));
    setNote(null);
    let c: Capture | null = null;
    try {
      c = await listenOnce(NOTE_LISTEN_MS, csrf.current);
    } catch {
      c = null;
    }
    if (!c) return setNote("Brak dostępu do mikrofonu.");
    noteCapture.current = c;
    setListening(true);
    let heard = "";
    try {
      heard = (await c.result).trim();
    } catch {
      heard = "";
    } finally {
      noteCapture.current = null;
      setListening(false);
    }
    if (!heard) return void speak("Nic nie usłyszałem.", csrf.current);
    const r = await send<{ items?: Note[] }>("POST", "/api/notes", csrf.current, { text: heard });
    if (!r.ok || !r.data.items?.length) {
      setNote("Nie udało się zapisać notatki.");
      return void speak("Nie udało się zapisać notatki.", csrf.current);
    }
    const added = r.data.items;
    setPanel((p) => (p?.kind === "notes" && p.items ? { ...p, items: [...p.items, ...added] } : { kind: "notes", items: null }));
    if (panel?.kind !== "notes") void loadNotes().then((open) => open && setPanel((p) => (p?.kind === "notes" ? { ...p, items: open } : p)));
    window.dispatchEvent(new Event(NOTES_CHANGED_EVENT));
    await speak(`Zapisałem: ${added.map((n) => n.text).join(", ")}.`, csrf.current);
  }

  const big = "flex flex-col items-center justify-center gap-1 rounded-3xl py-5 text-2xl font-bold shadow-sm transition active:scale-[0.97]";

  return (
    <div className="flex min-h-[80vh] flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Jazda</h1>
        <Link href="/" className="rounded-full border-2 border-slate-400 px-5 py-2 text-base font-medium dark:border-slate-500">
          Wyjdź
        </Link>
      </div>

      {/* Dotknięcie asystenta zatrzymuje odtwarzany brief, żeby nie mówiły dwa głosy naraz. */}
      <div onClickCapture={() => brief && stopBrief()}>
        <CommandBar drive />
      </div>

      {(brief || note) && (
        <p className="rounded-2xl bg-indigo-50 p-4 text-lg dark:bg-indigo-950/60" aria-live="polite">
          {brief ? `${brief.headline} · część ${brief.index + 1} z ${brief.count}` : note}
        </p>
      )}

      {panel && (
        <section className="max-h-[45vh] overflow-y-auto rounded-3xl border-2 border-slate-200 p-4 dark:border-slate-700" aria-live="polite">
          {panel.kind === "calendar" ? (
            <>
              <h2 className="mb-2 text-xl font-bold">Dziś</h2>
              {!panel.items ? (
                <p className="text-lg text-slate-500">Pobieram…</p>
              ) : !panel.items.length ? (
                <p className="text-lg">Na dziś nic więcej w kalendarzu.</p>
              ) : (
                <ul className="space-y-2">
                  {panel.items.map((it, i) => (
                    <li key={`${it.start}-${i}`} className="flex items-center gap-3">
                      <span className="h-10 w-2 shrink-0 rounded-full" style={{ backgroundColor: it.color }} aria-hidden />
                      <span className="w-24 shrink-0 text-xl font-semibold tabular-nums">{it.allDay ? "cały dzień" : it.now ? "teraz" : time(it.start)}</span>
                      <span className="min-w-0 flex-1 text-xl">
                        <span className="block truncate">{it.title}</span>
                        {!it.allDay && <span className="block text-sm text-slate-500">do {time(it.end)} · {it.account}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <>
              <h2 className="mb-2 text-xl font-bold">Do zrobienia</h2>
              {!panel.items ? (
                <p className="text-lg text-slate-500">Pobieram…</p>
              ) : !panel.items.length ? (
                <p className="text-lg">Nic do zrobienia.</p>
              ) : (
                <ul className="space-y-2">
                  {panel.items.map((n) => (
                    <li key={n.id}>
                      <button onClick={() => void toggleNote(n)} className="flex w-full items-center gap-4 rounded-2xl px-2 py-2 text-left active:bg-slate-100 dark:active:bg-slate-800">
                        <span
                          className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border-2 text-2xl ${n.done ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-400"}`}
                          aria-hidden
                        >
                          {n.done ? "✓" : ""}
                        </span>
                        <span className={`text-xl ${n.done ? "text-slate-400 line-through" : ""}`}>{n.text}</span>
                        <span className="sr-only">{n.done ? "zrobione, dotknij, żeby przywrócić" : "dotknij, żeby odhaczyć"}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {panel.items?.some((n) => n.done) && (
                <button onClick={() => void archiveChecked()} className="mt-3 w-full rounded-2xl border-2 border-slate-400 py-4 text-lg font-semibold dark:border-slate-500">
                  📦 Odhaczone do archiwum
                </button>
              )}
              <button
                onClick={() => void addNoteByVoice()}
                className={`mt-3 w-full rounded-2xl py-5 text-xl font-bold text-white transition active:scale-[0.98] ${listening ? "bg-rose-600" : "bg-indigo-700"}`}
              >
                {listening ? "● Słucham… dotknij, gdy skończysz" : "🎙 Dodaj notatkę"}
              </button>
            </>
          )}
        </section>
      )}

      <div className="mt-auto grid grid-cols-2 gap-3">
        <button onClick={() => void playBrief()} className={`${big} ${brief ? "bg-amber-500 text-slate-950" : "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950"}`}>
          <span aria-hidden>{brief ? "⏸" : "▶"}</span>
          {brief ? "Zatrzymaj" : "Brief"}
        </button>
        <button onClick={mails} className={`${big} bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950`}>
          <span aria-hidden>✉</span>
          Maile
        </button>
        <button onClick={() => void showCalendar()} className={`${big} ${panel?.kind === "calendar" ? "bg-indigo-700 text-white" : "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950"}`}>
          <span aria-hidden>📅</span>
          Kalendarz
        </button>
        <button onClick={() => void showNotes()} className={`${big} ${panel?.kind === "notes" ? "bg-indigo-700 text-white" : "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950"}`}>
          <span aria-hidden>✓</span>
          Notatki
        </button>
        <button onClick={stopAll} className={`${big} col-span-2 bg-rose-600 py-6 text-white`}>
          ■ Stop
        </button>
      </div>

      <p className="text-center text-sm text-slate-500">
        {awake ? "Ekran nie zgaśnie, dopóki ten widok jest otwarty." : "Ta przeglądarka może wygaszać ekran."} ·{" "}
        <Link href="/auto" className="underline">
          Tryb auto
        </Link>
      </p>
    </div>
  );
}
