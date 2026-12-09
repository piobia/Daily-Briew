"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getJson, getSession, send } from "@/lib/client/api";
import { captureLocal, captureServer, detectMode, reviewIntent, speak, speechRate, stopSpeaking, type Capture, type ReviewIntent, type SpeechMode } from "@/lib/client/speech";

type MailCard = { ref: string; from: string; subject: string; preview: string | null; account: string; date: string; left: number };
type ReviewResponse = { conversationId: string; card: MailCard | null; note: string | null; action: { id: string } | null };
type BriefItem = { id: string; createdAt: string; status: string };
type BriefDetail = { brief?: { id: string; audio: { status: string; parts: unknown[] } | null; content: { headline: string } | null } };
type Suggestion = { id: string; summary: string; state: "pending" | "busy" | "done" | "no" };
type Phase = "start" | "brief" | "mails" | "done";

/** Jeden fragment nagrania briefu w podanym odtwarzaczu (z szybkością mowy z nagłówka). */
function playPart(el: HTMLAudioElement, src: string, next: () => void, blocked: () => void) {
  el.src = src;
  el.playbackRate = speechRate();
  el.onended = next;
  el.onerror = next;
  el.play().catch(blocked);
}

/** Świeży brief do odsłuchania: z ostatnich 12 godzin. */
const FRESH_MS = 12 * 3600_000;
const ANSWER_MS = 6_000;

/**
 * Tryb auto: jedno dotknięcie „Start”, potem brief z nagrania i przegląd maili głosem.
 * Decyzje („usuń”, „zostaw”, „przeczytaj”, „koniec”) rozpoznajemy na miejscu, bez Claude.
 * Duże przyciski robią to samo, co głos, i zawsze ucinają mowę.
 */
export function AutoMode() {
  const [phase, setPhase] = useState<Phase>("start");
  const [card, setCard] = useState<MailCard | null>(null);
  const [status, setStatus] = useState("");
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [briefPart, setBriefPart] = useState<{ index: number; count: number; headline: string } | null>(null);
  const [trashed, setTrashed] = useState(0);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const csrf = useRef("");
  const conversation = useRef<string | null>(null);
  const mode = useRef<SpeechMode | null>(null);
  const capture = useRef<Capture | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  /** Rośnie przy każdym przycisku i przy wyjściu: przerwane kroki pętli kończą się po cichu. */
  const epoch = useRef(0);
  const cardRef = useRef<MailCard | null>(null);

  useEffect(() => {
    getSession().then((s) => (csrf.current = s?.csrfToken ?? ""));
    const e = epoch;
    const cap = capture;
    const au = audio;
    return () => {
      e.current++;
      stopSpeaking();
      cap.current?.stop();
      au.current?.pause();
    };
  }, []);

  function showCard(c: MailCard | null) {
    cardRef.current = c;
    setCard(c);
  }

  function interrupt() {
    epoch.current++;
    stopSpeaking();
    capture.current?.stop();
    audio.current?.pause();
    return epoch.current;
  }

  async function hear(ms: number): Promise<string> {
    mode.current ??= await detectMode();
    const m = mode.current;
    let c: Capture;
    try {
      if (m === "local") c = captureLocal(ms);
      else if (m === "server" || m === "downloadable") c = await captureServer(ms, csrf.current);
      else return "";
    } catch {
      setError("Brak dostępu do mikrofonu. Używaj przycisków.");
      mode.current = "none";
      return "";
    }
    capture.current = c;
    setListening(true);
    try {
      return (await c.result).trim();
    } catch {
      return "";
    } finally {
      capture.current = null;
      setListening(false);
    }
  }

  /* ---------- brief ---------- */

  async function start() {
    const at = interrupt();
    setError(null);
    setPhase("brief");
    setStatus("Szukam dzisiejszego briefu…");
    const list = await getJson<{ items: BriefItem[] }>("/api/briefs");
    if (at !== epoch.current) return;
    const fresh = list.ok ? list.data.items.find((b) => b.status === "done" && Date.now() - new Date(b.createdAt).getTime() < FRESH_MS) : undefined;
    const detail = fresh ? await getJson<BriefDetail>(`/api/briefs/${fresh.id}`) : null;
    if (at !== epoch.current) return;
    const b = detail?.ok ? detail.data.brief : undefined;
    if (!b || b.audio?.status !== "ready" || !b.audio.parts.length) {
      await speak(fresh ? "Brief nie ma jeszcze nagrania. Przechodzę do maili." : "Nie ma świeżego briefu. Przechodzę do maili.", csrf.current);
      if (at === epoch.current) void mails();
      return;
    }
    playBrief(b.id, b.audio.parts.length, b.content?.headline ?? "Brief", 0, at);
  }

  function playBrief(id: string, count: number, headline: string, index: number, at: number) {
    if (at !== epoch.current) return;
    if (index >= count) return void mails();
    setBriefPart({ index, count, headline });
    setStatus("Czytam brief.");
    audio.current ??= new Audio();
    playPart(audio.current, `/api/briefs/${id}/audio/${index}`, () => playBrief(id, count, headline, index + 1, at), () => setStatus("Dotknij „Dalej”, żeby kontynuować."));
  }

  /* ---------- maile ---------- */

  async function mails() {
    const at = interrupt();
    audio.current?.pause();
    setPhase("mails");
    setBriefPart(null);
    await nextMail(at);
  }

  async function nextMail(at: number) {
    setStatus("Biorę następny mail…");
    const r = await send<ReviewResponse>("POST", "/api/review", csrf.current, { action: "next", conversationId: conversation.current });
    if (at !== epoch.current) return;
    if (!r.ok) {
      setError("Nie udało się pobrać maila. Spróbuj „Dalej”.");
      return;
    }
    conversation.current = r.data.conversationId;
    showCard(r.data.card);
    setSuggestions([]);
    if (r.data.card) void loadSuggestions(r.data.card, r.data.conversationId);
    if (!r.data.card) return finish(at, r.data.note ?? "Nie ma więcej maili.");
    await ask(at, `Od ${r.data.card.from}. ${r.data.card.subject || "Bez tematu"}. Zostawić czy usunąć?`);
  }

  /** Czyta pytanie i słucha decyzji. Bez wyraźnej odpowiedzi czeka na przycisk. */
  async function ask(at: number, question: string) {
    setStatus("Zostawić czy usunąć?");
    await speak(question, csrf.current);
    for (let tries = 0; tries < 2 && at === epoch.current; tries++) {
      const heard = await hear(ANSWER_MS);
      if (at !== epoch.current) return;
      const intent = reviewIntent(heard);
      if (intent) return act(intent, at);
      if (mode.current === "none") break;
    }
    if (at === epoch.current) setStatus("Wybierz przyciskiem albo dotknij „Słuchaj”.");
  }

  async function act(intent: ReviewIntent, at: number) {
    const c = cardRef.current;
    if (intent === "stop") return finish(at, "Kończę przegląd.");
    if (intent === "keep" || !c) return nextMail(at);
    if (intent === "read") {
      await speak(c.preview ?? "Treści nie odczytuję na tym koncie.", csrf.current);
      if (at === epoch.current) await ask(at, "Zostawić czy usunąć?");
      return;
    }
    setStatus("Przenoszę do kosza…");
    const r = await send<ReviewResponse>("POST", "/api/review", csrf.current, { action: "trash", ref: c.ref, conversationId: conversation.current });
    const ok = r.ok && r.data.action ? await send<{ state: string }>("POST", `/api/actions/${r.data.action.id}/confirm`, csrf.current, { step: 0 }) : null;
    if (!ok?.ok || ok.data.state !== "done") {
      setError(r.ok && r.data.note ? r.data.note : "Nie udało się przenieść do kosza.");
      if (at === epoch.current) await nextMail(at);
      return;
    }
    setTrashed((n) => n + 1);
    if (at === epoch.current) await nextMail(at);
  }

  /** Propozycje do kalendarza z tego maila: dochodzą w tle, nie zatrzymują rozmowy. */
  async function loadSuggestions(c: MailCard, conversationId: string) {
    const r = await send<{ actions: { id: string; summary: string }[] }>("POST", "/api/review/suggest", csrf.current, { ref: c.ref, conversationId });
    if (!r.ok || cardRef.current?.ref !== c.ref) return;
    setSuggestions(r.data.actions.map((a) => ({ id: a.id, summary: a.summary, state: "pending" })));
  }

  async function decide(sg: Suggestion, yes: boolean) {
    setSuggestions((list) => list.map((x) => (x.id === sg.id ? { ...x, state: "busy" } : x)));
    const r = await send<{ state?: string }>("POST", `/api/actions/${sg.id}/${yes ? "confirm" : "reject"}`, csrf.current, yes ? { step: 0 } : undefined);
    const state: Suggestion["state"] = !r.ok ? "pending" : yes && r.data.state === "done" ? "done" : "no";
    setSuggestions((list) => list.map((x) => (x.id === sg.id ? { ...x, state } : x)));
  }

  async function finish(at: number, text: string) {
    showCard(null);
    setPhase("done");
    setStatus(text);
    await speak(text, csrf.current);
    if (at === epoch.current) setStatus("Gotowe.");
  }

  /** Przycisk: ucina mowę i od razu wykonuje decyzję. */
  function press(intent: ReviewIntent) {
    const at = interrupt();
    void act(intent, at);
  }

  function listenAgain() {
    const at = interrupt();
    void ask(at, "Słucham.");
  }

  function exit() {
    interrupt();
    setPhase("start");
    showCard(null);
    setStatus("");
  }

  const big = "rounded-3xl py-6 text-2xl font-semibold shadow-sm transition active:scale-[0.98] disabled:opacity-40";

  return (
    <div className="flex min-h-[75vh] flex-col gap-5">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Tryb auto</h1>
        {phase !== "start" && (
          <button onClick={exit} className="rounded-full border border-slate-300 px-4 py-2 text-sm dark:border-slate-700">
            Zakończ
          </button>
        )}
      </div>

      {phase === "start" && (
        <>
          <p className="text-slate-600 dark:text-slate-400">Najpierw przeczytam dzisiejszy brief, potem przejdziemy razem przez maile. Mów „usuń”, „zostaw”, „przeczytaj” albo „koniec”.</p>
          <button onClick={() => void start()} className={`${big} mt-auto bg-gradient-to-br from-indigo-500 to-indigo-700 py-10 text-3xl text-white`}>
            ▶ Start
          </button>
          <button onClick={() => void mails()} className={`${big} border border-slate-300 dark:border-slate-700`}>
            Od razu maile
          </button>
        </>
      )}

      {phase !== "start" && (
        <p className="flex items-center gap-2 text-lg text-slate-600 dark:text-slate-300" aria-live="polite">
          {listening && <span className="inline-block h-3 w-3 animate-ping rounded-full bg-rose-500" aria-hidden />}
          {listening ? "Słucham…" : status}
        </p>
      )}
      {error && <p className="text-rose-700 dark:text-rose-400">{error}</p>}

      {phase === "brief" && (
        <>
          {briefPart && (
            <div className="rounded-3xl border border-indigo-200 bg-indigo-50 p-6 dark:border-indigo-900 dark:bg-indigo-950/50">
              <p className="text-xl font-medium">{briefPart.headline}</p>
              <p className="mt-2 text-slate-600 dark:text-slate-400">
                Część {briefPart.index + 1} z {briefPart.count}
              </p>
            </div>
          )}
          <button onClick={() => void mails()} className={`${big} mt-auto bg-indigo-700 text-white`}>
            Dalej: maile
          </button>
        </>
      )}

      {phase === "mails" && card && (
        <>
          <article className="rounded-3xl border border-slate-200 bg-white/90 p-6 shadow-sm dark:border-slate-700 dark:bg-slate-900/90">
            <p className="flex justify-between text-sm text-slate-500">
              <span>{card.account}</span>
              <span>{card.left > 0 ? `zostało ${card.left}` : "ostatni"}</span>
            </p>
            <p className="mt-2 text-2xl font-semibold">{card.from}</p>
            <p className="mt-1 text-lg">{card.subject || "(bez tematu)"}</p>
            {card.preview && <p className="mt-3 line-clamp-5 text-slate-600 dark:text-slate-400">{card.preview}</p>}
          </article>
          {suggestions.map((sg) => (
            <div key={sg.id} className="rounded-2xl border border-indigo-300 bg-indigo-50/60 p-4 dark:border-indigo-800 dark:bg-indigo-950/40">
              <p className="text-sm font-medium text-indigo-800 dark:text-indigo-200">📅 Propozycja do kalendarza</p>
              <p className="mt-1">{sg.summary}</p>
              {sg.state === "done" ? (
                <p className="mt-2 text-emerald-700 dark:text-emerald-400">✓ Dodano</p>
              ) : sg.state === "no" ? (
                <p className="mt-2 text-slate-500">Pominięte</p>
              ) : (
                <div className="mt-3 flex gap-2">
                  <button onClick={() => void decide(sg, true)} disabled={sg.state === "busy"} className="flex-1 rounded-xl bg-indigo-700 py-3 font-medium text-white disabled:opacity-50">
                    Dodaj
                  </button>
                  <button onClick={() => void decide(sg, false)} disabled={sg.state === "busy"} className="flex-1 rounded-xl border border-slate-300 py-3 dark:border-slate-700">
                    Nie
                  </button>
                </div>
              )}
            </div>
          ))}
          <div className="mt-auto grid grid-cols-2 gap-3">
            <button onClick={() => press("keep")} className={`${big} border-2 border-slate-300 dark:border-slate-600`}>
              Zostaw
            </button>
            <button onClick={() => press("trash")} className={`${big} bg-rose-600 text-white`}>
              Do kosza
            </button>
            <button onClick={() => press("read")} className={`${big} border border-slate-300 py-4 text-lg dark:border-slate-700`}>
              Przeczytaj
            </button>
            <button onClick={listenAgain} className={`${big} border border-slate-300 py-4 text-lg dark:border-slate-700`}>
              🎙 Słuchaj
            </button>
          </div>
        </>
      )}

      {phase === "done" && (
        <div className="mt-6 space-y-4 text-center">
          <p className="text-3xl font-semibold">Gotowe</p>
          <p className="text-slate-600 dark:text-slate-400">Do kosza: {trashed}. Wszystko da się przywrócić z kosza Gmaila przez 30 dni.</p>
          <Link href="/" className="inline-block rounded-full bg-indigo-700 px-6 py-3 text-white">
            Ekran główny
          </Link>
        </div>
      )}
    </div>
  );
}
