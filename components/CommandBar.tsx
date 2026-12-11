"use client";
import { useEffect, useRef, useState } from "react";
import { getSession, send, sendStream } from "@/lib/client/api";
import { ActionEditor, type EventDraft } from "./ActionEditor";
import { TopicView, type TopicCard } from "./TopicView";
import { AssistantModelSwitch } from "./AssistantModelSwitch";
import {
  captureLocal,
  captureServer,
  COMMAND_EVENT,
  CALENDAR_CHANGED_EVENT,
  NOTES_CHANGED_EVENT,
  CONVERSATION_EVENT,
  CONVERSATION_KEY,
  FOCUS_EVENT,
  REVIEW_EVENT,
  STOP_EVENT,
  SPEAKING_EVENT,
  bargeInEnabled,
  canRecord,
  cardIntent,
  detectMode,
  endIntent,
  speechQueue,
  watchBargeIn,
  installLocal,
  speak,
  stopSpeaking,
  yesNo,
  type CardIntent,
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
  /** Karty starszych propozycji, które ta zastąpiła. */
  replaces?: string[];
  /** Nowy wpis do kalendarza: pola do „Edytuj”. */
  draft?: EventDraft;
};

/** Nowe propozycje na górze; karty, które zastąpiły, znikają; zostaje najwyżej 5 oczekujących. */
function mergeActions(fresh: ActionView[], prev: ActionView[]): ActionView[] {
  const gone = new Set(fresh.flatMap((a) => a.replaces ?? []));
  return [...fresh, ...prev.filter((a) => a.status === "pending" && !gone.has(a.id) && !fresh.some((f) => f.id === a.id))].slice(0, 5);
}

type MailCard = {
  ref: string;
  from: string;
  subject: string;
  preview: string | null;
  account: string;
  date: string;
  left: number;
};
type ServerTiming = { prepMs: number; modelMs: number[]; toolsMs: number; saveMs: number; model: string; cold: boolean };
type CommandResponse = {
  conversationId: string;
  reply: string;
  actions: ActionView[];
  mail?: MailCard | null;
  notesChanged?: boolean;
  topic?: TopicCard | null;
  steps?: number;
  timing?: ServerTiming;
};
type HeardTiming = Capture["timing"];

/** Pomiar jednej odpowiedzi trafia do Ustawień → Asystent (same liczby, bez treści). Błąd zapisu nic nie psuje. */
function reportTiming(csrf: string, heard: HeardTiming | null, sentAt: number, gotAt: number, audioAt: number | null, r: CommandResponse, ttsMs?: number | null) {
  const t = r.timing;
  if (!t) return;
  const from = heard?.stoppedAt ?? sentAt;
  const end = audioAt ?? gotAt;
  void send("POST", "/api/timings", csrf, {
    sttMode: heard?.mode ?? "typed",
    sttMs: heard?.sttMs ?? null,
    requestMs: Math.round(gotAt - sentAt),
    prepMs: t.prepMs,
    modelMs: t.modelMs.slice(0, 10),
    toolsMs: t.toolsMs,
    saveMs: t.saveMs,
    ttsMs: ttsMs !== undefined ? ttsMs : audioAt === null ? null : Math.max(0, Math.round(audioAt - gotAt)),
    totalMs: Math.max(0, Math.round(end - from)),
    cold: t.cold,
    model: t.model,
    steps: r.steps ?? t.modelMs.length,
  }).catch(() => undefined);
}
type ReviewResponse = {
  conversationId: string;
  card: MailCard | null;
  note: string | null;
  action: ActionView | null;
};
type ConfirmResponse = {
  state: "needs-second" | "done" | "failed";
  question?: string;
  action: ActionView;
};

/** Jedna wypowiedź: limit synchronicznego Speech-to-Text to 60 s. Sama rozmowa trwa, dopóki jej nie zakończysz. */
const MAX_LISTEN_MS = 55_000;
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Czeka, aż strona znowu będzie widoczna (ekran włączony, aplikacja na wierzchu). */
const visible = () =>
  new Promise<void>((r) => {
    const on = () => {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", on);
      r();
    };
    document.addEventListener("visibilitychange", on);
  });
/** Zegar poza komponentem (używany tylko w obsłudze kliknięcia). */
const elapsedClock = () => Date.now();
/** Zegar do pomiaru opóźnień (ta sama skala co znaczniki z nagrywania). */
const perfClock = () => performance.now();

const REVIEW_EXAMPLE = "Przejrzyjmy maile";
const EXAMPLES = [REVIEW_EXAMPLE, "Co mam jutro?", "Dodaj jutro o 15 dentystę"];
const YES_NO_MS = 5_000;
/** Tyle najwyżej czekamy na streszczenie maila, zanim przeczytamy samego nadawcę i temat. */
const SUMMARY_WAIT_MS = 9_000;
const CARD_QUESTION = "Do kalendarza, usunąć czy dalej?";

const ERRORS: Record<string, string> = {
  expired: "Minęło 5 minut. Powiedz polecenie jeszcze raz.",
  "not-pending": "Ta akcja jest już zakończona.",
  "stale-step": "To potwierdzenie już przyszło.",
  "not-found": "Nie ma już tej akcji.",
};

/** Pasek komend: rozmowa po jednym dotknięciu „Mów”, pole tekstowe i karty potwierdzeń. */
export function CommandBar({
  autoFocus = false,
  drive = false,
}: {
  autoFocus?: boolean;
  drive?: boolean;
}) {
  const [text, setText] = useState("");
  const [mode, setMode] = useState<SpeechMode | null>(null);
  const [listening, setListening] = useState(false);
  /** Pomiar ostatniego słuchania (koniec nagrania, czas rozpoznania). */
  const lastHeard = useRef<HeardTiming | null>(null);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<string | null>(null);
  /** Tryb rozmowy: ostatnio usłyszane polecenie (pokazane nad odpowiedzią). */
  const [heardText, setHeardText] = useState<string | null>(null);
  /** Lektor właśnie mówi (kula w trybie rozmowy). */
  const [speaking, setSpeakingState] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actions, setActions] = useState<ActionView[]>([]);
  const [second, setSecond] = useState<Record<string, string>>({});
  /** Brief o temacie z sieci: zdjęcie i źródła. */
  const [topic, setTopic] = useState<TopicCard | null>(null);
  /** Karta propozycji otwarta w „Edytuj”. */
  const [editing, setEditing] = useState<string | null>(null);
  const [card, setCard] = useState<MailCard | null>(null);
  const [quickBusy, setQuickBusy] = useState(false);
  /** Streszczenie maila z karty (1–2 zdania od modelu). */
  const [summary, setSummary] = useState<string | null>(null);
  /** Propozycje wpisów do kalendarza z maila na karcie (id oczekujących akcji). */
  const suggested = useRef<{ ref: string; ids: string[] } | null>(null);
  /** Karta przeglądu na ekranie: krótkie „dalej”, „usuń”, „do kalendarza” obsługujemy bez Claude. */
  const cardRef = useRef<MailCard | null>(null);
  /** Rośnie przy każdym dotknięciu przycisku karty: starsze wypowiedzi i odpowiedzi są wtedy pomijane. */
  const epoch = useRef(0);
  const conversation = useRef<string | null>(null);
  /** Wydarzenie otwarte w zakładce „Kalendarz”: asystent wie, o które chodzi w „przesuń to”. */
  const focus = useRef<string | null>(null);
  const capture = useRef<Capture | null>(null);
  /** Trwa rozmowa: po każdej odpowiedzi znowu słuchamy, aż do ciszy albo dotknięcia „Zakończ”. */
  const talking = useRef(false);
  const modeRef = useRef<SpeechMode | null>(null);
  /** Nagrywanie do serwera nie zadziałało na tym urządzeniu: zostajemy przy modelu w telefonie. */
  const serverFailed = useRef(false);
  const [inConversation, setInConversation] = useState(false);
  const csrf = useRef<string>("");
  const input = useRef<HTMLInputElement>(null);
  /** Przyciski ekranu jazdy („Maile”, „Stop”) wołają najnowsze wersje funkcji. */
  const latest = useRef({
    quickNext: async () => {},
    stopAll: () => {},
    cardAction: (async () => {}) as (i: CardIntent, voice: boolean) => Promise<void>,
  });

  useEffect(() => {
    getSession().then((s) => (csrf.current = s?.csrfToken ?? ""));
    try {
      conversation.current ??= sessionStorage.getItem(CONVERSATION_KEY);
    } catch {
      // brak dostępu do sessionStorage
    }
    const onSuggest = (e: Event) => {
      setText(String((e as CustomEvent).detail ?? ""));
      input.current?.focus();
      input.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    };
    const onReview = () => void latest.current.quickNext();
    const onStop = () => latest.current.stopAll();
    const onFocus = (e: Event) => (focus.current = ((e as CustomEvent).detail as string | null) ?? null);
    const onConversation = (e: Event) => (conversation.current = ((e as CustomEvent).detail as string | null) ?? null);
    window.addEventListener(COMMAND_EVENT, onSuggest);
    window.addEventListener(REVIEW_EVENT, onReview);
    window.addEventListener(STOP_EVENT, onStop);
    window.addEventListener(FOCUS_EVENT, onFocus);
    window.addEventListener(CONVERSATION_EVENT, onConversation);
    const onSpeaking = (e: Event) => setSpeakingState(Boolean((e as CustomEvent).detail));
    window.addEventListener(SPEAKING_EVENT, onSpeaking);
    if (autoFocus) input.current?.focus();
    return () => {
      window.removeEventListener(COMMAND_EVENT, onSuggest);
      window.removeEventListener(REVIEW_EVENT, onReview);
      window.removeEventListener(STOP_EVENT, onStop);
      window.removeEventListener(FOCUS_EVENT, onFocus);
      window.removeEventListener(CONVERSATION_EVENT, onConversation);
      window.removeEventListener(SPEAKING_EVENT, onSpeaking);
    };
  }, [autoFocus]);


  /** Rozmowa przetrwa przejście między zakładkami i stronami (do zamknięcia karty przeglądarki). */
  function setConversation(id: string | null) {
    conversation.current = id;
    try {
      if (id) sessionStorage.setItem(CONVERSATION_KEY, id);
      else sessionStorage.removeItem(CONVERSATION_KEY);
    } catch {
      // tryb prywatny: tylko w pamięci
    }
  }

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
      // W rozmowie mowę rozpoznaje Google (chirp_3 w Twoim GCP): dokładniej niż model w telefonie.
      // Model w telefonie tylko poza rozmową albo gdy nagrywanie się nie uda.
      if (m === "local" && talking.current && canRecord() && !serverFailed.current) {
        try {
          return await captureServer(maxMs, await token());
        } catch {
          serverFailed.current = true;
        }
      }
      if (m === "local") return captureLocal(maxMs);
      if (m === "server" || m === "downloadable")
        return await captureServer(maxMs, await token());
      setError("Ta przeglądarka nie nagrywa dźwięku. Wpisz polecenie.");
    } catch {
      setError(
        "Brak dostępu do mikrofonu. Zezwól na mikrofon w przeglądarce albo wpisz polecenie.",
      );
    }
    return null;
  }

  /** Jedno wysłuchanie: kończy się samo, gdy przestaniesz mówić. Zwraca tekst albo "". */
  async function hear(maxMs: number): Promise<string> {
    const c = await listen(maxMs);
    if (!c) return "";
    capture.current = c;
    lastHeard.current = c.timing;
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
    // Rozmowa trwa, aż powiesz „koniec” albo dotkniesz „Zakończ”/„Stop”. Cisza i błędy mikrofonu jej nie kończą:
    // po kilku pustych próbach z rzędu chwilę czekamy i słuchamy dalej (po 4 zmieniamy sposób rozpoznawania).
    let quickFails = 0;
    while (talking.current) {
      // Ekran zgaszony albo inna aplikacja: mikrofon i tak nie działa, czekamy na powrót.
      if (document.hidden) await visible();
      if (!talking.current) break;
      const started = elapsedClock();
      const at = epoch.current;
      const heard = await hear(MAX_LISTEN_MS);
      if (!talking.current) break;
      // Dotknięto przycisku karty w trakcie słuchania: to, co padło, nie jest poleceniem.
      if (at !== epoch.current) {
        quickFails = 0;
        continue;
      }
      if (!heard) {
        quickFails = elapsedClock() - started < 1500 ? quickFails + 1 : 0;
        if (quickFails === 4 && modeRef.current === "local") serverFailed.current = !serverFailed.current;
        if (quickFails >= 3) {
          setError("Mikrofon chwilowo nie odpowiada. Słucham dalej…");
          await pause(Math.min(5000, 1000 * (quickFails - 2)));
        }
        continue;
      }
      if (quickFails >= 3) setError(null);
      quickFails = 0;
      // „Koniec”, „dziękuję, to wszystko”: kończy rozmowę głosem.
      if (endIntent(heard)) break;
      // Odpowiedź na pytanie z karty maila: od razu, bez Claude.
      const ci = cardRef.current ? cardIntent(heard) : null;
      if (ci) {
        setHeardText(heard);
        await latest.current.cardAction(ci, true);
        continue;
      }
      setText(heard);
      // Przegląd maili: po decyzji „do kosza” sami prosimy o następny mail.
      let command: string | null = heard;
      let heardTiming: HeardTiming | null = lastHeard.current;
      while (command && talking.current) {
        command = await submit(command, heardTiming);
        heardTiming = null;
      }
    }
    endConversation();
  }

  function endConversation() {
    talking.current = false;
    setInConversation(false);
    setHeardText(null);
    capture.current?.stop();
    capture.current = null;
    stopSpeaking();
  }

  /** Wysyła polecenie. Zwraca następne polecenie do wysłania od razu (przegląd maili) albo null. */
  async function submit(command: string, heard: HeardTiming | null = null): Promise<string | null> {
    const t = command.trim();
    if (!t || busy) return null;
    setBusy(true);
    setError(null);
    setReply(null);
    setHeardText(talking.current ? t : null);
    const at = epoch.current;
    const sentAt = perfClock();
    const csrf = await token();
    // Odpowiedź przychodzi kawałkami: pokazujemy ją na bieżąco, a lektor czyta od pierwszego zdania.
    let streamed = "";
    let queue: ReturnType<typeof speechQueue> | null = null;
    let audioAt: number | null = null;
    let firstTextAt: number | null = null;
    let barged = false;
    let stopWatch: (() => void) | null = null;
    const startWatch = () => {
      if (stopWatch || !talking.current || !bargeInEnabled(drive)) return;
      stopWatch = () => undefined;
      void watchBargeIn(() => {
        barged = true;
        stopSpeaking();
      }).then((off) => {
        // Lektor skończył, zanim mikrofon się włączył: od razu wyłączamy nasłuch.
        if (stopWatch === null) off();
        else stopWatch = off;
      });
    };
    const onFirstAudio = () => {
      audioAt ??= perfClock();
    };
    const r = await sendStream<CommandResponse & { error?: string }>(
      "/api/command",
      csrf,
      { text: t, conversationId: conversation.current, focus: focus.current, ...(drive ? { drive: true } : {}) },
      (d) => {
        if (at !== epoch.current) return;
        firstTextAt ??= perfClock();
        streamed += d;
        setReply(streamed.trim());
        if (!queue) {
          queue = speechQueue(csrf, onFirstAudio);
          startWatch();
        }
        queue.push(d);
      },
    );
    const gotAt = perfClock();
    setBusy(false);
    if (r.ok && r.data.notesChanged) window.dispatchEvent(new Event(NOTES_CHANGED_EVENT));
    // Karta tematu zostaje do następnej odpowiedzi, która jej nie ma.
    if (r.ok && at === epoch.current) setTopic(r.data.topic ?? null);
    const finishWatch = () => {
      const off = stopWatch;
      stopWatch = null;
      off?.();
    };
    // W międzyczasie dotknięto przycisku karty: ta odpowiedź jest już nieaktualna.
    if (at !== epoch.current) {
      finishWatch();
      if (r.ok) setConversation(r.data.conversationId);
      return null;
    }
    if (!r.ok) {
      finishWatch();
      stopSpeaking();
      setError(
        r.status === 409
          ? "Komendy wymagają klucza Claude."
          : "Nie udało się. Spróbuj jeszcze raz.",
      );
      // Następna próba zaczyna nową rozmowę, żeby jeden błąd nie blokował kolejnych.
      if (r.status !== 409) setConversation(null);
      return null;
    }
    setConversation(r.data.conversationId);
    setText("");
    setReply(r.data.reply);
    if (r.data.mail !== undefined && r.data.mail !== null) {
      setCard(r.data.mail);
      if (cardRef.current?.ref !== r.data.mail.ref) {
        setSummary(null);
        suggested.current = null;
      }
      cardRef.current = r.data.mail;
      // Asystent sam streszcza mail na głos; tu tylko streszczenie na karcie i propozycje do kalendarza.
      void suggest(r.data.mail, at);
    }
    setActions((prev) => mergeActions(r.data.actions, prev));
    const only = r.data.actions.length === 1 ? r.data.actions[0] : null;
    const trash = only?.tool === "trash_email" && talking.current;
    const q = queue as ReturnType<typeof speechQueue> | null;
    if (q) {
      // Część odpowiedzi już słychać: czytamy resztę.
      await q.finish();
    } else if (!trash) {
      startWatch();
      await speak(r.data.reply, csrf, onFirstAudio);
    }
    finishWatch();
    const fromText = firstTextAt ?? gotAt;
    reportTiming(csrf, heard, sentAt, gotAt, audioAt, r.data, audioAt === null ? null : Math.max(0, Math.round(audioAt - fromText)));
    if (at !== epoch.current) return null;
    // Przerwano lektora głosem: od razu słuchamy, bez pytania o potwierdzenie (karta zostaje na ekranie).
    if (barged) return null;
    // Jedna nowa propozycja: czytamy ją i słuchamy „tak” albo „nie”.
    if (only && talking.current) {
      // Przy koszu model już zapytał w strumieniu („Do kosza?”): wtedy samo „Potwierdzasz?”.
      const decided = await voiceDecision(only, trash && q ? "" : only.summary);
      if (trash && decided && talking.current) return "Następny mail.";
    }
    return null;
  }

  /** Pyta głosem „tak/nie”. Zwraca true, gdy padła wyraźna odpowiedź. */
  async function voiceDecision(
    a: ActionView,
    question: string,
  ): Promise<boolean> {
    const m = modeRef.current;
    if (m !== "local" && m !== "server") return false;
    const at = epoch.current;
    await speak(question ? `${question}. Potwierdzasz?` : "Potwierdzasz?", await token());
    if (!talking.current || at !== epoch.current) return false;
    const heard = await hear(YES_NO_MS);
    if (at !== epoch.current) return false;
    const d = yesNo(heard);
    if (d === "yes") await confirm(a);
    else if (d === "no") await reject(a);
    return d !== null;
  }

  /** Przycisk karty: ucina mowę i słuchanie, a odpowiedzi w drodze idą do kosza. */
  function interrupt() {
    epoch.current++;
    stopSpeaking();
    capture.current?.stop();
  }

  /** „Zostaw” albo po koszu: następny mail na karcie, krótko na głos. */
  async function quickNext() {
    interrupt();
    const at = epoch.current;
    setQuickBusy(true);
    setError(null);
    const r = await send<ReviewResponse & { error?: string }>(
      "POST",
      "/api/review",
      await token(),
      { action: "next", conversationId: conversation.current },
    );
    setQuickBusy(false);
    if (at !== epoch.current) return;
    if (!r.ok) return setError("Nie udało się pobrać następnego maila.");
    setConversation(r.data.conversationId);
    const c = r.data.card;
    setCard(c);
    cardRef.current = c;
    setSummary(null);
    suggested.current = null;
    if (!c) {
      const say = r.data.note ?? "Nie ma więcej maili.";
      setReply(say);
      return void (await speak(say, await token()));
    }
    setReply(null);
    // Streszczenie przychodzi razem z propozycjami do kalendarza; gdy się spóźnia, czytamy nadawcę i temat.
    const s = await Promise.race([
      suggest(c, at),
      new Promise<string>((res) => setTimeout(() => res(""), SUMMARY_WAIT_MS)),
    ]);
    if (at !== epoch.current) return;
    const say = s
      ? `${s} ${CARD_QUESTION}`
      : `Od ${c.from}. ${c.subject || "Bez tematu"}. ${CARD_QUESTION}`;
    await speak(say, await token());
  }

  /** „Do kalendarza” na karcie: jedna propozycja to jedno dotknięcie (głosem: „tak”). */
  async function toCalendar(c: MailCard, voice: boolean) {
    const ids = suggested.current?.ref === c.ref ? suggested.current.ids : [];
    const pending = actions.filter((a) => ids.includes(a.id) && a.status === "pending");
    if (pending.length === 1) {
      const a = pending[0];
      if (voice && talking.current) await voiceDecision(a, a.summary);
      else await confirm(a);
      return;
    }
    if (pending.length > 1) {
      const say = "Mam kilka propozycji. Wybierz właściwą poniżej.";
      setReply(say);
      return void (await speak(say, await token()));
    }
    // Brak gotowej propozycji: prosimy asystenta (zna ten mail z rozmowy).
    interrupt();
    let next: string | null = "Wstaw do kalendarza to, o czym jest ten mail.";
    while (next) next = await submit(next);
  }

  async function cardAction(i: CardIntent, voice: boolean) {
    const c = cardRef.current;
    if (!c) return;
    if (i === "next") return quickNext();
    if (i === "trash") return quickTrash(c);
    return toCalendar(c, voice);
  }

  /** „Do kosza” na karcie: dotknięcie to potwierdzenie (jedno, kosz da się cofnąć przez 30 dni). */
  async function quickTrash(c: MailCard) {
    interrupt();
    const at = epoch.current;
    setQuickBusy(true);
    setError(null);
    // Głosowe propozycje kosza, które jeszcze czekają, przestają być aktualne.
    for (const a of actions)
      if (a.status === "pending" && a.tool === "trash_email") void dismiss(a);
    const r = await send<ReviewResponse & { error?: string }>(
      "POST",
      "/api/review",
      await token(),
      { action: "trash", ref: c.ref, conversationId: conversation.current },
    );
    if (r.ok) setConversation(r.data.conversationId);
    if (!r.ok || !r.data.action) {
      setQuickBusy(false);
      return setError(
        r.ok ? (r.data.note ?? "Nie udało się.") : "Nie udało się.",
      );
    }
    const done = await send<ConfirmResponse & { error?: string }>(
      "POST",
      `/api/actions/${r.data.action.id}/confirm`,
      await token(),
      { step: 0 },
    );
    setQuickBusy(false);
    if (!done.ok || done.data.state !== "done")
      return setError(
        done.ok
          ? (done.data.action.result ?? "Nie udało się.")
          : "Nie udało się przenieść do kosza.",
      );
    if (at !== epoch.current) return;
    await quickNext();
  }

  /** Propozycje wpisów do kalendarza z pokazanego maila: dochodzą w tle, gdy karta już jest na ekranie. */
  async function suggest(c: MailCard, at: number): Promise<string> {
    const id = conversation.current;
    if (!id) return "";
    const r = await send<{ actions: ActionView[]; summary?: string }>(
      "POST",
      "/api/review/suggest",
      await token(),
      { ref: c.ref, conversationId: id },
    );
    if (!r.ok || cardRef.current?.ref !== c.ref || at !== epoch.current) return "";
    if (r.data.summary) setSummary(r.data.summary);
    if (!r.data.actions.length) return r.data.summary ?? "";
    suggested.current = { ref: c.ref, ids: r.data.actions.map((a) => a.id) };
    setActions((prev) => mergeActions(r.data.actions, prev));
    return r.data.summary ?? "";
  }

  async function dismiss(a: ActionView) {
    const r = await send<{ action: ActionView }>(
      "POST",
      `/api/actions/${a.id}/reject`,
      await token(),
    );
    if (r.ok) replace(r.data.action);
  }

  function replace(a: ActionView) {
    setActions((prev) => prev.map((x) => (x.id === a.id ? a : x)));
  }

  async function confirm(a: ActionView) {
    const r = await send<ConfirmResponse & { error?: string }>(
      "POST",
      `/api/actions/${a.id}/confirm`,
      await token(),
      { step: a.confirmationsGiven },
    );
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
    if (r.data.state === "done" && a.tool.endsWith("_event")) window.dispatchEvent(new Event(CALENDAR_CHANGED_EVENT));
    await speak(r.data.action.result ?? "", await token());
  }

  async function reject(a: ActionView) {
    const r = await send<{ action: ActionView }>(
      "POST",
      `/api/actions/${a.id}/reject`,
      await token(),
    );
    if (r.ok) replace(r.data.action);
    await speak("Anulowane.", await token());
  }

  useEffect(() => {
    latest.current = {
      quickNext,
      cardAction,
      stopAll: () => {
        interrupt();
        endConversation();
      },
    };
  });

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
    <section
      className={
        inConversation
          ? "fixed inset-0 z-50 overflow-y-auto bg-gradient-to-b from-white to-indigo-50 px-5 pb-10 pt-[max(1.25rem,env(safe-area-inset-top))] dark:from-slate-950 dark:to-indigo-950"
          : "rounded-3xl border border-indigo-200/80 bg-gradient-to-br from-white/90 to-indigo-50/80 p-5 shadow-sm backdrop-blur dark:border-indigo-900/60 dark:from-slate-900/80 dark:to-indigo-950/60"
      }
      aria-label="Asystent głosowy"
      aria-modal={inConversation || undefined}
      role={inConversation ? "dialog" : undefined}
    >
      {inConversation ? (
        <div className="mx-auto flex max-w-md flex-col items-center">
          <div className="flex w-full items-center justify-between">
            <span className="text-sm font-medium text-slate-500">Rozmowa z asystentem</span>
            <button
              type="button"
              onClick={() => {
                interrupt();
                endConversation();
              }}
              aria-label="Zakończ rozmowę"
              className="grid h-12 w-12 place-items-center rounded-full bg-slate-200 text-2xl text-slate-700 active:scale-95 dark:bg-slate-800 dark:text-slate-200"
            >
              ✕
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              // Dotknięcie kuli w trakcie mowy: cisza i słuchanie (jak wejście w słowo).
              if (speaking) stopSpeaking();
              else capture.current?.stop();
            }}
            aria-label={speaking ? "Przerwij i mów" : listening ? "Skończyłem mówić" : "Asystent"}
            className="my-8 grid h-56 w-56 place-items-center"
          >
            <span
              className={`block h-48 w-48 rounded-full shadow-2xl transition-colors ${
                listening
                  ? "orb-listening bg-gradient-to-br from-sky-300 via-indigo-400 to-violet-500 shadow-indigo-500/40"
                  : busy
                    ? "orb-thinking bg-[conic-gradient(from_0deg,#818cf8,#c084fc,#38bdf8,#818cf8)] shadow-violet-500/40"
                    : speaking
                      ? "orb-speaking bg-gradient-to-br from-amber-300 via-orange-400 to-rose-500 shadow-orange-500/40"
                      : "bg-gradient-to-br from-slate-300 to-slate-400 dark:from-slate-600 dark:to-slate-700"
              }`}
              aria-hidden
            />
          </button>
          <p className="text-center text-xl font-medium" aria-live="polite">
            {listening ? "Słucham…" : busy ? "Myślę…" : speaking ? "Mówię… (możesz mi przerwać)" : "Chwila…"}
          </p>
          {heardText && <p className="mt-3 text-center text-slate-500">„{heardText}”</p>}
          <p className="mt-2 text-center text-xs text-slate-400">Powiedz „koniec”, żeby zakończyć.</p>
        </div>
      ) : drive ? (
        <button
          type="button"
          disabled={(busy && !inConversation) || mode === "none"}
          onClick={() => void toggleConversation()}
          aria-pressed={inConversation}
          className={`relative flex w-full select-none flex-col items-center justify-center gap-2 rounded-3xl py-10 text-3xl font-bold text-white shadow-lg transition active:scale-[0.98] disabled:opacity-50 ${
            inConversation
              ? "bg-rose-600 shadow-rose-600/30"
              : "bg-gradient-to-br from-indigo-500 to-indigo-700 shadow-indigo-600/30"
          }`}
        >
          {listening && (
            <span
              className="absolute inset-0 animate-pulse rounded-3xl bg-rose-500/30"
              aria-hidden
            />
          )}
          <span className="relative">
            {inConversation ? "■ Zakończ rozmowę" : "🎙 Mów"}
          </span>
          <span
            className="relative text-base font-normal text-white/90"
            aria-live="polite"
          >
            {status}
          </span>
        </button>
      ) : (
        <div className="flex items-center gap-4">
          <button
            type="button"
            disabled={(busy && !inConversation) || mode === "none"}
            onClick={() => void toggleConversation()}
            aria-pressed={inConversation}
            aria-label={inConversation ? "Zakończ rozmowę" : "Mów"}
            className={`relative grid h-16 w-16 shrink-0 select-none place-items-center rounded-full text-white shadow-lg transition disabled:opacity-50 ${
              inConversation
                ? "bg-rose-600 shadow-rose-600/30"
                : "bg-gradient-to-br from-indigo-500 to-indigo-700 shadow-indigo-600/30 active:scale-95"
            }`}
          >
            {listening && (
              <span
                className="absolute inset-0 animate-ping rounded-full bg-rose-500/40"
                aria-hidden
              />
            )}
            {inConversation ? (
              <svg
                viewBox="0 0 24 24"
                className="relative h-6 w-6"
                fill="currentColor"
                aria-hidden
              >
                <rect x="6" y="6" width="12" height="12" rx="2.5" />
              </svg>
            ) : (
              <svg
                viewBox="0 0 24 24"
                className="h-7 w-7"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <rect x="9" y="2.5" width="6" height="12" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3.5" />
              </svg>
            )}
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-medium">Asystent</h2>
              <AssistantModelSwitch />
            </div>
            <p
              className="text-sm text-slate-600 dark:text-slate-400"
              aria-live="polite"
            >
              {status}
            </p>
          </div>
        </div>
      )}

      {!drive && !inConversation && (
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
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            )}
          </button>
        </form>
      )}

      {!drive && !inConversation && !reply && !card && (
        <div className="mt-3 flex flex-wrap gap-2">
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => {
                // Przegląd maili od razu na karcie, bez czekania na Claude.
                if (ex === REVIEW_EXAMPLE) return void quickNext();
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

      {!drive && !inConversation && mode === "downloadable" && (
        <p className="mt-3 text-xs text-slate-500">
          Polski może być rozpoznawany na tym urządzeniu, bez wysyłania dźwięku.{" "}
          <button
            className="underline"
            onClick={() =>
              installLocal().then(() => detectMode().then(setMode))
            }
          >
            Pobierz polski
          </button>
        </p>
      )}

      {error && (
        <p className="mt-3 text-sm text-rose-700 dark:text-rose-400">{error}</p>
      )}
      {card && (
        <article
          className="mt-3 rounded-2xl border border-slate-200 bg-white/90 p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900/90"
          aria-label="Mail do przeglądu"
        >
          <p className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span className="truncate">
              {card.account} ·{" "}
              {new Date(card.date).toLocaleString("pl-PL", {
                timeZone: "Europe/Warsaw",
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
            <span className="shrink-0">
              {card.left > 0 ? `zostało ${card.left}` : "ostatni"}
            </span>
          </p>
          <p className="mt-1 truncate font-medium">{card.from}</p>
          <p className="text-sm">{card.subject || "(bez tematu)"}</p>
          {summary ? (
            <p className={`mt-2 rounded-xl bg-indigo-50 p-2 dark:bg-indigo-950/60 ${drive ? "text-lg" : "text-sm"}`}>
              {summary}
            </p>
          ) : (
            card.preview && (
              <p className="mt-2 line-clamp-4 text-sm text-slate-600 dark:text-slate-400">
                {card.preview}
              </p>
            )
          )}
          <div className="mt-3 grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={quickBusy}
              onClick={() => void quickNext()}
              className={`rounded-xl border border-slate-300 font-medium active:scale-[0.98] disabled:opacity-50 dark:border-slate-600 ${drive ? "py-6 text-xl" : "py-3"}`}
            >
              Dalej
            </button>
            <button
              type="button"
              disabled={quickBusy || busy}
              onClick={() => void toCalendar(card, false)}
              className={`rounded-xl bg-indigo-600 font-medium text-white shadow-sm active:scale-[0.98] disabled:opacity-50 ${drive ? "py-6 text-lg leading-tight" : "py-3 text-sm"}`}
            >
              Do kalendarza
            </button>
            <button
              type="button"
              disabled={quickBusy}
              onClick={() => void quickTrash(card)}
              className={`rounded-xl bg-rose-600 font-medium text-white shadow-sm active:scale-[0.98] disabled:opacity-50 ${drive ? "py-6 text-xl" : "py-3"}`}
            >
              Usuń
            </button>
          </div>
        </article>
      )}
      {topic && <TopicView topic={topic} drive={drive} />}
      {reply && (
        <p
          className={`mt-3 rounded-2xl rounded-tl-md bg-white/80 p-3 shadow-sm dark:bg-slate-800/80 ${drive ? "text-lg" : ""}`}
        >
          {reply}
        </p>
      )}

      {actions.length > 0 && (
        <ul className="mt-3 space-y-2">
          {actions.map((a) => (
            <li
              key={a.id}
              className={`rounded-xl border p-3 ${a.destructive ? "border-rose-300 dark:border-rose-800" : "border-indigo-300 dark:border-indigo-800"}`}
            >
              <p>{a.summary}</p>
              {a.warning && (
                <p className="mt-1 text-sm text-amber-700 dark:text-amber-400">
                  {a.warning}
                </p>
              )}
              {a.status === "pending" && editing === a.id && a.draft ? (
                <ActionEditor<ActionView>
                  id={a.id}
                  draft={a.draft}
                  conversationId={conversation.current}
                  onCancel={() => setEditing(null)}
                  onSaved={(n, conv) => {
                    setEditing(null);
                    setConversation(conv);
                    setActions((prev) => mergeActions([n], prev));
                  }}
                />
              ) : a.status === "pending" ? (
                <div
                  className={`mt-2 flex items-center gap-2 ${drive ? "flex-wrap" : ""}`}
                >
                  {second[a.id] && a.confirmationsGiven > 0 && (
                    <span className="font-medium text-rose-700 dark:text-rose-400">
                      {second[a.id]}
                    </span>
                  )}
                  <button
                    onClick={() => confirm(a)}
                    className={`rounded-lg text-white ${drive ? "flex-1 py-5 text-xl" : "px-3 py-1"} ${a.destructive ? "bg-rose-700" : "bg-indigo-700"}`}
                  >
                    {a.destructive && a.confirmationsGiven === 0
                      ? "Usuń"
                      : "Tak"}
                  </button>
                  <button
                    onClick={() => reject(a)}
                    className={`rounded-lg border border-slate-300 dark:border-slate-700 ${drive ? "flex-1 py-5 text-xl" : "px-3 py-1"}`}
                  >
                    Nie
                  </button>
                  {a.draft && !a.draft.recurring && (
                    <button
                      onClick={() => setEditing(a.id)}
                      className={`rounded-lg border border-slate-300 dark:border-slate-700 ${drive ? "flex-1 py-5 text-xl" : "px-3 py-1"}`}
                    >
                      Edytuj
                    </button>
                  )}
                </div>
              ) : (
                <p className="mt-1 text-sm text-slate-500">
                  {a.status === "done"
                    ? `✓ ${a.result ?? "Zrobione."}`
                    : a.status === "rejected"
                      ? "Odrzucone."
                      : a.status === "expired"
                        ? "Wygasło."
                        : (a.result ?? "Nie udało się.")}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
