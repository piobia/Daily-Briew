"use client";
import { useEffect, useRef, useState } from "react";
import { getSession, send } from "@/lib/client/api";
import {
  captureLocal,
  captureServer,
  COMMAND_EVENT,
  detectMode,
  installLocal,
  speak,
  stopSpeaking,
  yesNo,
  type Capture,
  type SpeechMode,
} from "@/lib/client/speech";

type ActionView = {
  id: string;
  tool: string;
  summary: string;
  warning: string | null;
  destructive: boolean;
  confirmationsNeeded: number;
  confirmationsGiven: number;
  status: "pending" | "executing" | "done" | "failed" | "rejected" | "expired";
  result: string | null;
  expireAt: string;
};

type CommandResponse = { conversationId: string; reply: string; actions: ActionView[] };
type ConfirmResponse = { state: "needs-second" | "done" | "failed"; question?: string; action: ActionView };

/** Jedna wypowiedź: limit synchronicznego Speech-to-Text to 60 s. Sama rozmowa trwa, dopóki jej nie zakończysz. */
const MAX_LISTEN_MS = 55_000;
/** Zegar poza komponentem (używany tylko w obsłudze kliknięcia). */
const elapsedClock = () => Date.now();

const EXAMPLES = ["Przejrzyjmy maile", "Co mam jutro?", "Dodaj jutro o 15 dentystę"];
const YES_NO_MS = 5_000;

const ERRORS: Record<string, string> = {
  expired: "Minęło 5 minut. Powiedz polecenie jeszcze raz.",
  "not-pending": "Ta akcja jest już zakończona.",
  "stale-step": "To potwierdzenie już przyszło.",
  "not-found": "Nie ma już tej akcji.",
};

/** Pasek komend: rozmowa po jednym dotknięciu „Mów”, pole tekstowe i karty potwierdzeń. */
export function CommandBar({ autoFocus = false }: { autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const [mode, setMode] = useState<SpeechMode | null>(null);
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actions, setActions] = useState<ActionView[]>([]);
  const [second, setSecond] = useState<Record<string, string>>({});
  const conversation = useRef<string | null>(null);
  const capture = useRef<Capture | null>(null);
  /** Trwa rozmowa: po każdej odpowiedzi znowu słuchamy, aż do ciszy albo dotknięcia „Zakończ”. */
  const talking = useRef(false);
  const modeRef = useRef<SpeechMode | null>(null);
  const [inConversation, setInConversation] = useState(false);
  const csrf = useRef<string>("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getSession().then((s) => (csrf.current = s?.csrfToken ?? ""));
    const onSuggest = (e: Event) => {
      setText(String((e as CustomEvent).detail ?? ""));
      input.current?.focus();
      input.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    };
    window.addEventListener(COMMAND_EVENT, onSuggest);
    if (autoFocus) input.current?.focus();
    return () => window.removeEventListener(COMMAND_EVENT, onSuggest);
  }, [autoFocus]);

  async function token() {
    if (!csrf.current) csrf.current = (await getSession())?.csrfToken ?? "";
    return csrf.current;
  }

  /** Sposób rozpoznawania ustalamy dopiero przy pierwszym naciśnięciu „Mów”, nie przy wczytaniu strony. */
  async function currentMode(): Promise<SpeechMode> {
    if (modeRef.current) return modeRef.current;
    const m = await detectMode();
    modeRef.current = m;
    setMode(m);
    return m;
  }

  async function listen(maxMs: number): Promise<Capture | null> {
    const m = await currentMode();
    try {
      if (m === "local") return captureLocal(maxMs);
      if (m === "server" || m === "downloadable") return await captureServer(maxMs, await token());
      setError("Ta przeglądarka nie nagrywa dźwięku. Wpisz polecenie.");
    } catch {
      setError("Brak dostępu do mikrofonu. Zezwól na mikrofon w przeglądarce albo wpisz polecenie.");
    }
    return null;
  }

  /** Jedno wysłuchanie: kończy się samo, gdy przestaniesz mówić. Zwraca tekst albo "". */
  async function hear(maxMs: number): Promise<string> {
    const c = await listen(maxMs);
    if (!c) return "";
    capture.current = c;
    setListening(true);
    try {
      return (await c.result).trim();
    } catch {
      setError("Nie udało się rozpoznać mowy. Wpisz polecenie.");
      return "";
    } finally {
      capture.current = null;
      setListening(false);
    }
  }

  /** Dotknięcie „Mów”: rozmowa w pętli (słucham → odpowiadam → słucham). Ponowne dotknięcie kończy. */
  async function toggleConversation() {
    if (talking.current) return endConversation();
    if (busy) return;
    stopSpeaking();
    setError(null);
    talking.current = true;
    setInConversation(true);
    // Rozmowa trwa, aż dotkniesz „Zakończ”. Cisza nie kończy rozmowy: po prostu słuchamy dalej.
    // Wyjątek: mikrofon, który od razu i kilka razy z rzędu nic nie zwraca (błąd), kończy pętlę.
    let quickFails = 0;
    while (talking.current) {
      const started = elapsedClock();
      const heard = await hear(MAX_LISTEN_MS);
      if (!talking.current) break;
      if (!heard) {
        quickFails = elapsedClock() - started < 1500 ? quickFails + 1 : 0;
        if (quickFails >= 3) {
          setError("Mikrofon nie odpowiada. Dotknij „Mów” jeszcze raz albo wpisz polecenie.");
          break;
        }
        continue;
      }
      quickFails = 0;
      setText(heard);
      // Przegląd maili: po decyzji „do kosza” sami prosimy o następny mail.
      let command: string | null = heard;
      while (command && talking.current) command = await submit(command);
    }
    endConversation();
  }

  function endConversation() {
    talking.current = false;
    setInConversation(false);
    capture.current?.stop();
    capture.current = null;
    stopSpeaking();
  }

  /** Wysyła polecenie. Zwraca następne polecenie do wysłania od razu (przegląd maili) albo null. */
  async function submit(command: string): Promise<string | null> {
    const t = command.trim();
    if (!t || busy) return null;
    setBusy(true);
    setError(null);
    setReply(null);
    const r = await send<CommandResponse & { error?: string }>("POST", "/api/command", await token(), { text: t, conversationId: conversation.current });
    setBusy(false);
    if (!r.ok) {
      setError(r.status === 409 ? "Komendy wymagają klucza Claude." : "Nie udało się. Spróbuj jeszcze raz.");
      // Następna próba zaczyna nową rozmowę, żeby jeden błąd nie blokował kolejnych.
      if (r.status !== 409) conversation.current = null;
      return null;
    }
    conversation.current = r.data.conversationId;
    setText("");
    setReply(r.data.reply);
    setActions((prev) => [...r.data.actions, ...prev.filter((a) => a.status === "pending")].slice(0, 5));
    const only = r.data.actions.length === 1 ? r.data.actions[0] : null;
    const trash = only?.tool === "trash_email" && talking.current;
    // Przy koszu w rozmowie pytanie zada voiceDecision; nie czytamy dwa razy tego samego.
    if (!trash) await speak(r.data.reply, await token());
    // Jedna nowa propozycja: czytamy ją i słuchamy „tak” albo „nie”.
    if (only && talking.current) {
      const decided = await voiceDecision(only, only.summary);
      if (trash && decided && talking.current) return "Następny mail.";
    }
    return null;
  }

  /** Pyta głosem „tak/nie”. Zwraca true, gdy padła wyraźna odpowiedź. */
  async function voiceDecision(a: ActionView, question: string): Promise<boolean> {
    const m = modeRef.current;
    if (m !== "local" && m !== "server") return false;
    await speak(`${question}. Potwierdzasz?`, await token());
    if (!talking.current) return false;
    const d = yesNo(await hear(YES_NO_MS));
    if (d === "yes") await confirm(a);
    else if (d === "no") await reject(a);
    return d !== null;
  }

  function replace(a: ActionView) {
    setActions((prev) => prev.map((x) => (x.id === a.id ? a : x)));
  }

  async function confirm(a: ActionView) {
    const r = await send<ConfirmResponse & { error?: string }>("POST", `/api/actions/${a.id}/confirm`, await token(), { step: a.confirmationsGiven });
    if (!r.ok) {
      const msg = ERRORS[r.data.error ?? ""] ?? "Nie udało się potwierdzić.";
      setError(msg);
      if (r.data.error === "expired") replace({ ...a, status: "expired" });
      return;
    }
    replace(r.data.action);
    if (r.data.state === "needs-second") {
      const q = r.data.question ?? "Na pewno usunąć?";
      setSecond((s) => ({ ...s, [a.id]: q }));
      await voiceDecision(r.data.action, q);
      return;
    }
    await speak(r.data.action.result ?? "", await token());
  }

  async function reject(a: ActionView) {
    const r = await send<{ action: ActionView }>("POST", `/api/actions/${a.id}/reject`, await token());
    if (r.ok) replace(r.data.action);
    await speak("Anulowane.", await token());
  }

  const status = listening
    ? "Słucham…"
    : busy
      ? "Myślę…"
      : inConversation
        ? "Rozmowa trwa. Dotknij, żeby zakończyć."
        : mode === "none"
          ? "Ta przeglądarka nie nagrywa dźwięku. Wpisz polecenie."
          : "Dotknij i powiedz, co zrobić.";

  return (
    <section className="rounded-3xl border border-indigo-200/80 bg-gradient-to-br from-white/90 to-indigo-50/80 p-5 shadow-sm backdrop-blur dark:border-indigo-900/60 dark:from-slate-900/80 dark:to-indigo-950/60" aria-label="Asystent głosowy">
      <div className="flex items-center gap-4">
        <button
          type="button"
          disabled={(busy && !inConversation) || mode === "none"}
          onClick={() => void toggleConversation()}
          aria-pressed={inConversation}
          aria-label={inConversation ? "Zakończ rozmowę" : "Mów"}
          className={`relative grid h-16 w-16 shrink-0 select-none place-items-center rounded-full text-white shadow-lg transition disabled:opacity-50 ${
            inConversation ? "bg-rose-600 shadow-rose-600/30" : "bg-gradient-to-br from-indigo-500 to-indigo-700 shadow-indigo-600/30 active:scale-95"
          }`}
        >
          {listening && <span className="absolute inset-0 animate-ping rounded-full bg-rose-500/40" aria-hidden />}
          {inConversation ? (
            <svg viewBox="0 0 24 24" className="relative h-6 w-6" fill="currentColor" aria-hidden>
              <rect x="6" y="6" width="12" height="12" rx="2.5" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <rect x="9" y="2.5" width="6" height="12" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3.5" />
            </svg>
          )}
        </button>
        <div className="min-w-0">
          <h2 className="text-lg font-medium">Asystent</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400" aria-live="polite">
            {status}
          </p>
        </div>
      </div>

      <form
        className="mt-4 flex items-center gap-2 rounded-full border border-slate-300 bg-white/70 py-1 pl-4 pr-1 focus-within:border-indigo-500 dark:border-slate-700 dark:bg-slate-950/40"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(text);
        }}
      >
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={1000}
          placeholder="lub wpisz polecenie"
          aria-label="Polecenie"
          className="min-w-0 flex-1 bg-transparent py-1.5 outline-none"
        />
        <button
          type="submit"
          disabled={busy || !text.trim()}
          aria-label="Wyślij"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-indigo-700 text-white disabled:opacity-30"
        >
          {busy ? (
            "…"
          ) : (
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          )}
        </button>
      </form>

      {!inConversation && !reply && (
        <div className="mt-3 flex flex-wrap gap-2">
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => {
                setText(ex);
                input.current?.focus();
              }}
              className="rounded-full border border-slate-300 px-3 py-1 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-400"
            >
              {ex}
            </button>
          ))}
        </div>
      )}

      {mode === "downloadable" && (
        <p className="mt-3 text-xs text-slate-500">
          Polski może być rozpoznawany na tym urządzeniu, bez wysyłania dźwięku.{" "}
          <button className="underline" onClick={() => installLocal().then(() => detectMode().then(setMode))}>
            Pobierz polski
          </button>
        </p>
      )}

      {error && <p className="mt-3 text-sm text-rose-700 dark:text-rose-400">{error}</p>}
      {reply && <p className="mt-3 rounded-2xl rounded-tl-md bg-white/80 p-3 shadow-sm dark:bg-slate-800/80">{reply}</p>}

      {actions.length > 0 && (
        <ul className="mt-3 space-y-2">
          {actions.map((a) => (
            <li key={a.id} className={`rounded-xl border p-3 ${a.destructive ? "border-rose-300 dark:border-rose-800" : "border-indigo-300 dark:border-indigo-800"}`}>
              <p>{a.summary}</p>
              {a.warning && <p className="mt-1 text-sm text-amber-700 dark:text-amber-400">{a.warning}</p>}
              {a.status === "pending" ? (
                <div className="mt-2 flex items-center gap-2">
                  {second[a.id] && a.confirmationsGiven > 0 && <span className="font-medium text-rose-700 dark:text-rose-400">{second[a.id]}</span>}
                  <button onClick={() => confirm(a)} className={`rounded-lg px-3 py-1 text-white ${a.destructive ? "bg-rose-700" : "bg-indigo-700"}`}>
                    {a.destructive && a.confirmationsGiven === 0 ? "Usuń" : "Tak"}
                  </button>
                  <button onClick={() => reject(a)} className="rounded-lg border border-slate-300 px-3 py-1 dark:border-slate-700">
                    Nie
                  </button>
                </div>
              ) : (
                <p className="mt-1 text-sm text-slate-500">
                  {a.status === "done" ? `✓ ${a.result ?? "Zrobione."}` : a.status === "rejected" ? "Odrzucone." : a.status === "expired" ? "Wygasło." : a.result ?? "Nie udało się."}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
