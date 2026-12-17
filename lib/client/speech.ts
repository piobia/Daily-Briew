"use client";

/**
 * Rozpoznawanie mowy w przeglądarce. Używamy wyłącznie rozpoznawania NA URZĄDZENIU
 * (processLocally). Rozpoznawanie w chmurze przeglądarki (np. serwery Google
 * w Chrome) nie jest nigdy używane: gdy lokalne nie działa, nagrywamy dźwięk
 * i wysyłamy go do Speech-to-Text w Twoim projekcie GCP (/api/stt).
 */

type Availability = "available" | "downloadable" | "downloading" | "unavailable";

type RecognitionResultEvent = { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> };
type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  processLocally?: boolean;
  onresult: ((e: RecognitionResultEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type RecognitionCtor = {
  new (): Recognition;
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<Availability>;
  install?: (o: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
};

const LANG = "pl-PL";

function ctor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type SpeechMode = "local" | "downloadable" | "server" | "none";

/**
 * Znacznik próby lokalnego rozpoznawania. Gdy zapytanie o dostępność zawiesi
 * kartę przeglądarki (zdarza się w niektórych wersjach Chrome), znacznik zostaje
 * na „pending” i przy następnym razie pomijamy rozpoznawanie lokalne.
 */
const PROBE_KEY = "brief.speech-probe";

function probeAllowed(): boolean {
  try {
    return localStorage.getItem(PROBE_KEY) !== "pending";
  } catch {
    return false;
  }
}

function setProbe(v: "pending" | "ok") {
  try {
    localStorage.setItem(PROBE_KEY, v);
  } catch {
    // tryb prywatny: bez znacznika
  }
}

/** Jaki sposób rozpoznawania mamy: lokalny, do pobrania, przez serwer albo żaden. Wywoływać dopiero po geście użytkownika. */
export async function detectMode(): Promise<SpeechMode> {
  const C = ctor();
  if (C?.available && probeAllowed()) {
    setProbe("pending");
    try {
      const a = await C.available({ langs: [LANG], processLocally: true });
      setProbe("ok");
      if (a === "available") return "local";
      if (a === "downloadable" || a === "downloading") return "downloadable";
    } catch {
      setProbe("ok");
      // brak obsługi: dalej nagrywanie
    }
  }
  const canRecord = typeof window !== "undefined" && "MediaRecorder" in window && !!navigator.mediaDevices?.getUserMedia;
  return canRecord ? "server" : "none";
}

/** Czy da się nagrywać do rozpoznania przez serwer (Speech-to-Text w Twoim GCP). */
export function canRecord(): boolean {
  return typeof window !== "undefined" && "MediaRecorder" in window && !!navigator.mediaDevices?.getUserMedia;
}

/** Pobranie polskiego modelu na urządzenie (Chrome). */
export async function installLocal(): Promise<boolean> {
  const C = ctor();
  if (!C?.install) return false;
  try {
    return await C.install({ langs: [LANG], processLocally: true });
  } catch {
    return false;
  }
}

/**
 * Jedno słuchanie. `timing` (pomiar opóźnień): chwila końca nagrania (performance.now())
 * i czas rozpoznania przez serwer; przy rozpoznawaniu na urządzeniu sttMs = null.
 */
export type Capture = { stop(): void; result: Promise<string>; timing: { mode: "local" | "server"; stoppedAt: number | null; sttMs: number | null } };

/** Słuchanie lokalne (na urządzeniu). Bez `continuous` rozpoznawanie samo kończy się po ciszy. */
export function captureLocal(maxMs: number): Capture {
  const C = ctor()!;
  const r = new C();
  r.lang = LANG;
  r.interimResults = false;
  r.continuous = false;
  r.processLocally = true;
  let text = "";
  const timing: Capture["timing"] = { mode: "local", stoppedAt: null, sttMs: null };
  const result = new Promise<string>((resolve, reject) => {
    r.onresult = (e) => {
      text = Array.from(e.results)
        .map((x) => x[0]?.transcript ?? "")
        .join(" ");
    };
    r.onerror = (e) => (e.error === "no-speech" || e.error === "aborted" ? resolve("") : reject(new Error(e.error)));
    r.onend = () => {
      timing.stoppedAt = performance.now();
      resolve(text.trim());
    };
  });
  r.start();
  const timer = setTimeout(() => r.stop(), maxMs);
  return {
    stop: () => {
      clearTimeout(timer);
      r.stop();
    },
    result,
    timing,
  };
}

function pickMime(): string | null {
  for (const m of ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"]) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return null;
}

/** Parametry wykrywania końca wypowiedzi. */
export const SILENCE_MS = 1200;
export const NO_SPEECH_MS = 8000;
/** Najwyższy poziom tła (RMS); wyżej to już mowa. */
const MAX_FLOOR = 0.03;
/** Głośność, która od razu znaczy „ktoś mówi”. */
const SPEECH_LEVEL = 0.08;

/**
 * Wykrywanie mowy i ciszy na podstawie głośności (bez wysyłania czegokolwiek).
 * Zwraca „stop”, gdy po mowie trwa cisza `silenceMs`, albo gdy przez `noSpeechMs` nikt nic nie powiedział.
 */
export function silenceDetector(opts: { silenceMs?: number; noSpeechMs?: number } = {}) {
  const silenceMs = opts.silenceMs ?? SILENCE_MS;
  const noSpeechMs = opts.noSpeechMs ?? NO_SPEECH_MS;
  let floor: number | null = null;
  let spoke = false;
  let lastLoud = 0;
  return {
    /** level: RMS 0–1, t: ms od początku nagrania. */
    push(level: number, t: number): "continue" | "stop" | "no-speech" {
      if (t < 300) {
        // Tło mierzymy na początku, ale z limitem: ktoś, kto mówi od pierwszej chwili
        // (np. po przerwaniu lektora), nie może podnieść progu ponad własny głos.
        floor = Math.min(MAX_FLOOR, floor === null ? level : Math.max(floor, level));
        if (level > SPEECH_LEVEL) {
          spoke = true;
          lastLoud = t;
        }
        return "continue";
      }
      const threshold = Math.max(0.02, (floor ?? 0) * 2.5);
      if (level > threshold) {
        spoke = true;
        lastLoud = t;
      }
      if (spoke && t - lastLoud >= silenceMs) return "stop";
      if (!spoke && t >= noSpeechMs) return "no-speech";
      return "continue";
    },
    get spoke() {
      return spoke;
    },
  };
}

/** Nagranie (Opus) i rozpoznanie w Speech-to-Text Twojego projektu GCP. Kończy się samo po ciszy. */
export async function captureServer(maxMs: number, csrfToken: string): Promise<Capture> {
  const mime = pickMime();
  if (!mime) throw new Error("no-recorder");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const rec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const timing: Capture["timing"] = { mode: "server", stoppedAt: null, sttMs: null };
  const stopped = new Promise<void>((resolve) => (rec.onstop = () => {
    timing.stoppedAt = performance.now();
    resolve();
  }));
  rec.start();
  const timer = setTimeout(() => rec.state === "recording" && rec.stop(), maxMs);
  // Koniec wypowiedzi: głośność z mikrofonu liczona lokalnie.
  const audio = new AudioContext();
  const analyser = audio.createAnalyser();
  analyser.fftSize = 1024;
  audio.createMediaStreamSource(stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  const detector = silenceDetector();
  const started = performance.now();
  const poll = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    const verdict = detector.push(Math.sqrt(sum / buf.length), performance.now() - started);
    if (verdict !== "continue" && rec.state === "recording") rec.stop();
  }, 100);
  const result = (async () => {
    await stopped;
    clearInterval(poll);
    clearTimeout(timer);
    audio.close().catch(() => undefined);
    stream.getTracks().forEach((t) => t.stop());
    const blob = new Blob(chunks, { type: mime.split(";")[0] });
    if (!detector.spoke || blob.size < 1000) return "";
    const res = await fetch("/api/stt", { method: "POST", headers: { "Content-Type": blob.type, "X-CSRF-Token": csrfToken }, body: blob });
    if (!res.ok) throw new Error(`stt-${res.status}`);
    const text = ((await res.json()) as { text?: string }).text ?? "";
    if (timing.stoppedAt !== null) timing.sttMs = Math.round(performance.now() - timing.stoppedAt);
    return text;
  })();
  return {
    stop: () => {
      clearTimeout(timer);
      if (rec.state === "recording") rec.stop();
    },
    result,
    timing,
  };
}

/**
 * Jedno wysłuchanie poza rozmową z asystentem (np. „Dodaj notatkę” w trybie jazdy).
 * Ten sam sposób rozpoznawania co w rozmowie: na urządzeniu, a gdy się nie da, Speech-to-Text w Twoim GCP.
 * null = ta przeglądarka nie nagrywa.
 */
export async function listenOnce(maxMs: number, csrfToken: string): Promise<Capture | null> {
  const m = await detectMode();
  if (m === "local") return captureLocal(maxMs);
  if (m === "server" || m === "downloadable") return captureServer(maxMs, csrfToken);
  return null;
}

/** Odpowiedzi czyta lektor briefu (Speechify przez serwer, klucz zostaje na serwerze); głos telefonu tylko awaryjnie. */
/** Szybkość mowy asystenta (ustawiana w nagłówku, wspólna dla wszystkich zakładek). */
export const RATE_KEY = "brief.speech-rate";
export const RATE_EVENT = "brief:rate";
export const RATES = [1, 1.25, 1.5, 1.75, 2];
export function speechRate(): number {
  if (typeof window === "undefined") return 1;
  const r = Number(localStorage.getItem(RATE_KEY));
  return RATES.includes(r) ? r : 1;
}
export function setSpeechRate(r: number) {
  localStorage.setItem(RATE_KEY, String(r));
  if (current) current.audio.playbackRate = r;
  window.dispatchEvent(new CustomEvent(RATE_EVENT, { detail: r }));
}

/** Aktualnie odtwarzana odpowiedź (żeby dotknięcie przycisku mogło ją od razu uciąć). */
let current: { audio: HTMLAudioElement; done: () => void } | null = null;

/**
 * Dzieli odpowiedź na pierwsze zdanie i resztę. Krótkie pierwsze nagranie przychodzi szybciej,
 * więc lektor zaczyna mówić wcześniej, a reszta pobiera się w tym czasie.
 */
export function splitForSpeech(text: string): string[] {
  const t = text.trim();
  if (t.length < 90) return [t];
  const m = /^(.{15,220}?[.!?…])\s+(?=\S)/s.exec(t);
  if (!m) return [t];
  const rest = t.slice(m[0].length).trim();
  return rest ? [m[1], rest] : [t];
}

async function fetchTts(text: string, csrfToken: string): Promise<Blob | null> {
  try {
    const res = await fetch("/api/tts", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken }, body: JSON.stringify({ text }) });
    return res.ok ? await res.blob() : null;
  } catch {
    return null;
  }
}

function playBlob(blob: Blob, rate: number, onStart?: () => void): Promise<void> {
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  audio.playbackRate = rate;
  return new Promise<void>((resolve) => {
    const done = () => {
      if (current?.audio === audio) current = null;
      URL.revokeObjectURL(url);
      setSpeaking(false);
      resolve();
    };
    current = { audio, done };
    audio.onended = done;
    audio.onerror = done;
    audio.onplaying = () => {
      setSpeaking(true);
      onStart?.();
    };
    audio.play().catch(done);
  });
}

function speakBrowser(text: string, rate: number, onStart?: () => void): Promise<void> {
  if (!("speechSynthesis" in window)) return Promise.resolve();
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = LANG;
  u.rate = rate;
  const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith("pl"));
  if (voice) u.voice = voice;
  return new Promise<void>((resolve) => {
    u.onstart = () => {
      setSpeaking(true);
      onStart?.();
    };
    u.onend = () => {
      setSpeaking(false);
      resolve();
    };
    u.onerror = () => {
      setSpeaking(false);
      resolve();
    };
    synth.speak(u);
  });
}

/** `onStart`: wywoływane raz, gdy słychać pierwszy dźwięk (pomiar opóźnień). */
export async function speak(text: string, csrfToken: string, onStart?: () => void): Promise<void> {
  if (!text) return;
  stopSpeaking();
  const mine = generation;
  const rate = speechRate();
  let started = false;
  const first = () => {
    if (started) return;
    started = true;
    onStart?.();
  };
  if (text.length <= 1800) {
    // Wszystkie części pobieramy od razu, odtwarzamy po kolei.
    const parts = splitForSpeech(text);
    const blobs = parts.map((p) => fetchTts(p, csrfToken));
    for (let i = 0; i < parts.length; i++) {
      const blob = await blobs[i];
      // Ucięte w trakcie pobierania nagrania: nie odtwarzamy go później.
      if (mine !== generation) return;
      if (!blob) {
        // Lektor niedostępny: resztę czyta głos przeglądarki.
        await speakBrowser(parts.slice(i).join(" "), rate, first);
        return;
      }
      await playBlob(blob, rate, first);
      if (mine !== generation) return;
    }
    return;
  }
  if (mine !== generation) return;
  await speakBrowser(text, rate, first);
}

/** Lektor mówi albo milknie (detail: boolean): kula trybu rozmowy pokazuje „mówię”. */
export const SPEAKING_EVENT = "brief:speaking";
function setSpeaking(on: boolean) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(SPEAKING_EVENT, { detail: on }));
}

/**
 * Pierwsze pełne zdanie z bufora: kończy się na . ! ? … i spację. Pierwsze może być krótkie
 * (szybki start), kolejne łączymy do `minChars`, żeby nie wysyłać do lektora pojedynczych słów.
 * Zwraca [zdanie, reszta] albo null, gdy zdanie jeszcze się nie skończyło.
 */
export function takeSentence(buf: string, minChars: number): [string, string] | null {
  const re = /[.!?…]+["”»)]?\s+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(buf))) {
    const end = m.index + m[0].length;
    const sentence = buf.slice(0, end).trim();
    if (sentence.length >= minChars) return [sentence, buf.slice(end)];
  }
  return null;
}

export type SpeechQueue = {
  /** Kolejny kawałek tekstu ze strumienia odpowiedzi. */
  push(delta: string): void;
  /** Koniec odpowiedzi: czyta resztę i czeka, aż lektor skończy (albo zostanie ucięty). */
  finish(): Promise<void>;
  /** Czy cokolwiek trafiło już do lektora. */
  readonly started: boolean;
};

/**
 * Lektor dla odpowiedzi w strumieniu: każde skończone zdanie od razu idzie do Speechify
 * (pobieranie równolegle), a odtwarzanie po kolei. Pierwsze zdanie słychać, zanim model skończy.
 */
export function speechQueue(csrfToken: string, onStart?: () => void): SpeechQueue {
  stopSpeaking();
  const mine = generation;
  const rate = speechRate();
  let buf = "";
  let started = false;
  let first = true;
  let heard = false;
  const onFirst = () => {
    if (heard) return;
    heard = true;
    onStart?.();
  };
  let chain: Promise<void> = Promise.resolve();
  const enqueue = (sentence: string) => {
    if (!sentence || mine !== generation) return;
    started = true;
    const blob = sentence.length <= 1800 ? fetchTts(sentence, csrfToken) : Promise.resolve(null);
    chain = chain.then(async () => {
      if (mine !== generation) return;
      const b = await blob;
      if (mine !== generation) return;
      if (!b) return speakBrowser(sentence, rate, onFirst);
      await playBlob(b, rate, onFirst);
    });
  };
  return {
    push(delta) {
      buf += delta;
      for (;;) {
        const next = takeSentence(buf, first ? 12 : 80);
        if (!next) break;
        first = false;
        enqueue(next[0]);
        buf = next[1];
      }
    },
    finish() {
      const rest = buf.trim();
      buf = "";
      if (rest) enqueue(rest);
      return chain;
    },
    get started() {
      return started;
    },
  };
}

const IOS = () => typeof navigator !== "undefined" && /iPhone|iPad|iPod/i.test(navigator.userAgent);
/** Przerywanie głosem (ustawienie na tym urządzeniu). Na iPhonie domyślnie wyłączone: mikrofon ścisza tam lektora. */
export const BARGE_IN_KEY = "brief.barge-in";
/** `preferOn`: tryb jazdy, gdzie przerywanie głosem jest domyślnie włączone także na iPhonie. */
export function bargeInEnabled(preferOn = false): boolean {
  if (typeof window === "undefined") return false;
  const v = localStorage.getItem(BARGE_IN_KEY);
  return v === null ? preferOn || !IOS() : v === "1";
}
export function setBargeIn(on: boolean) {
  localStorage.setItem(BARGE_IN_KEY, on ? "1" : "0");
}

/**
 * Wykrywanie wejścia w słowo, gdy mówi lektor. Próg liczymy względem typowego poziomu
 * w mikrofonie podczas odtwarzania (echo lektora po usunięciu przez przeglądarkę):
 * Twój głos przy telefonie musi być wyraźnie głośniejszy i trwać chwilę.
 */
export function bargeInDetector(opts: { warmupMs?: number; holdMs?: number; minLevel?: number; factor?: number } = {}) {
  const warmup = opts.warmupMs ?? 500;
  const hold = opts.holdMs ?? 350;
  const minLevel = opts.minLevel ?? 0.04;
  const factor = opts.factor ?? 3;
  const recent: number[] = [];
  let loudSince: number | null = null;
  return {
    /** level: RMS 0–1, t: ms od startu. true = ktoś zaczął mówić. */
    push(level: number, t: number): boolean {
      const sorted = [...recent].sort((a, b) => a - b);
      const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : level;
      recent.push(level);
      if (recent.length > 60) recent.shift();
      if (t < warmup) return false;
      if (level > Math.max(minLevel, median * factor)) {
        loudSince ??= t;
        return t - loudSince >= hold;
      }
      loudSince = null;
      return false;
    },
  };
}

/** Nasłuch podczas mowy lektora. Wywołuje onVoice raz i sam się wyłącza. Zwraca funkcję wyłączającą. */
export async function watchBargeIn(onVoice: () => void): Promise<() => void> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch {
    return () => undefined;
  }
  const audio = new AudioContext();
  const analyser = audio.createAnalyser();
  analyser.fftSize = 1024;
  audio.createMediaStreamSource(stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  const detector = bargeInDetector();
  const t0 = performance.now();
  let off = false;
  const stop = () => {
    if (off) return;
    off = true;
    clearInterval(poll);
    audio.close().catch(() => undefined);
    stream.getTracks().forEach((t) => t.stop());
  };
  const poll = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    if (detector.push(Math.sqrt(sum / buf.length), performance.now() - t0)) {
      stop();
      onVoice();
    }
  }, 50);
  return stop;
}

/** Rośnie przy każdym ucięciu mowy; mowa sprawdza go po pobraniu nagrania. */
let generation = 0;

/** Ucina mowę asystenta: nagranie lektora i głos przeglądarki. */
export function stopSpeaking() {
  generation++;
  if (current) {
    const c = current;
    current = null;
    c.audio.pause();
    c.done();
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
}

/** „tak” / „nie” z krótkiej odpowiedzi głosowej. */
export function yesNo(text: string): "yes" | "no" | null {
  // Całe słowa (\b nie działa przy polskich znakach na końcu, np. „potwierdź”).
  const words = new Set(text.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean));
  const any = (list: string[]) => list.some((w) => words.has(w));
  if (any(["nie", "anuluj", "odrzuć", "stop", "zostaw", "zostawić"])) return "no";
  if (any(["tak", "potwierdzam", "potwierdź", "zgoda", "dobrze", "ok", "okej", "usuń", "wyrzuć", "kosza"])) return "yes";
  return null;
}

/** Krótkie „koniec”, „zakończ”, „dziękuję, to wszystko”: koniec rozmowy głosowej (bez wysyłania do Claude). */
export function endIntent(text: string): boolean {
  const words = text.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  if (!words.length || words.length > 4) return false;
  const set = new Set(words);
  if (["koniec", "zakończ", "zakończmy", "kończymy", "wystarczy"].some((w) => set.has(w))) return true;
  return set.has("to") && set.has("wszystko");
}

/** Wstawienie polecenia z briefu („Proponowane działania”) do paska komend. */
export const COMMAND_EVENT = "brief:command";
/** Ekran jazdy: „Maile” (następny mail na karcie asystenta) i „Stop” (ucina rozmowę i mowę). */
export const REVIEW_EVENT = "brief:review";
export const STOP_EVENT = "brief:stop";
/** Okno „Nowe spotkanie”: „Powiedz, a ja wypełnię” zaczyna rozmowę z asystentem. */
export const TALK_EVENT = "brief:talk";
/** Zakładka „Kalendarz”: otwarte wydarzenie (detail: odnośnik e… albo null) dla asystenta. */
export const FOCUS_EVENT = "brief:focus";
/** Ta sama rozmowa dla kalendarza i asystenta (detail: id rozmowy). */
export const CONVERSATION_EVENT = "brief:conversation";
/** Potwierdzona zmiana w kalendarzu: zakładka odświeża listę. */
export const CALENDAR_CHANGED_EVENT = "brief:calendar-changed";
/** Karta „Spotkania”: „Umów spotkanie” otwiera okno nowego spotkania w kalendarzu. */
export const NEW_MEETING_EVENT = "brief:new-meeting";
/** Zmieniły się spotkania (np. wysłana prośba o termin): karta „Spotkania” wczytuje listę od nowa. */
export const MEETINGS_CHANGED_EVENT = "brief:meetings-changed";
/** Asystent dopisał, odhaczył albo usunął notatkę: zakładka odświeża listę. */
export const NOTES_CHANGED_EVENT = "brief:notes-changed";
export const CONVERSATION_KEY = "brief.conversation";
export function suggestCommand(text: string) {
  window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: text }));
}

export type ReviewIntent = "trash" | "keep" | "read" | "stop";

export type CardIntent = "calendar" | "trash" | "next";

/**
 * Przegląd maili na karcie asystenta: krótka odpowiedź na „Do kalendarza, usunąć czy dalej?”
 * obsłużona od razu, bez Claude. Dłuższe zdania (np. „usuń spotkanie jutro”) idą do asystenta.
 */
export function cardIntent(text: string): CardIntent | null {
  const words = text.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  if (!words.length || words.length > 4) return null;
  const set = new Set(words);
  const any = (list: string[]) => list.some((w) => set.has(w));
  if (words.some((w) => w.startsWith("kalendarz")) || any(["wstaw", "wpisz"])) return "calendar";
  if (any(["usuń", "usun", "kosz", "kosza", "wyrzuć", "skasuj", "spam"])) return "trash";
  if (any(["dalej", "następny", "następna", "kolejny", "kolejna", "pomiń", "zostaw", "zostawić"])) return "next";
  return null;
}

/** Decyzja w trybie auto z krótkiej wypowiedzi, bez Claude (szybko). Stop wygrywa, potem kosz. */
export function reviewIntent(text: string): ReviewIntent | null {
  const words = new Set(text.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean));
  const any = (list: string[]) => list.some((w) => words.has(w));
  if (any(["stop", "koniec", "zakończ", "wystarczy", "skończ", "kończymy"])) return "stop";
  if (any(["usuń", "usun", "kosz", "kosza", "wyrzuć", "skasuj", "śmieci", "spam"])) return "trash";
  if (any(["przeczytaj", "czytaj", "całość", "treść", "więcej"])) return "read";
  if (any(["zostaw", "zostawić", "dalej", "następny", "następna", "pomiń", "nie", "zostaje", "kolejny"])) return "keep";
  return null;
}
