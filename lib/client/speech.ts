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

export type Capture = { stop(): void; result: Promise<string> };

/** Słuchanie lokalne (na urządzeniu). */
export function captureLocal(maxMs: number): Capture {
  const C = ctor()!;
  const r = new C();
  r.lang = LANG;
  r.interimResults = false;
  r.continuous = true;
  r.processLocally = true;
  let text = "";
  const result = new Promise<string>((resolve, reject) => {
    r.onresult = (e) => {
      text = Array.from(e.results)
        .map((x) => x[0]?.transcript ?? "")
        .join(" ");
    };
    r.onerror = (e) => (e.error === "no-speech" || e.error === "aborted" ? resolve("") : reject(new Error(e.error)));
    r.onend = () => resolve(text.trim());
  });
  r.start();
  const timer = setTimeout(() => r.stop(), maxMs);
  return {
    stop: () => {
      clearTimeout(timer);
      r.stop();
    },
    result,
  };
}

function pickMime(): string | null {
  for (const m of ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"]) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return null;
}

/** Nagranie (Opus) i rozpoznanie w Speech-to-Text Twojego projektu GCP. */
export async function captureServer(maxMs: number, csrfToken: string): Promise<Capture> {
  const mime = pickMime();
  if (!mime) throw new Error("no-recorder");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const rec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise<void>((resolve) => (rec.onstop = () => resolve()));
  rec.start();
  const timer = setTimeout(() => rec.state === "recording" && rec.stop(), maxMs);
  const result = (async () => {
    await stopped;
    stream.getTracks().forEach((t) => t.stop());
    const blob = new Blob(chunks, { type: mime.split(";")[0] });
    if (blob.size < 1000) return "";
    const res = await fetch("/api/stt", { method: "POST", headers: { "Content-Type": blob.type, "X-CSRF-Token": csrfToken }, body: blob });
    if (!res.ok) throw new Error(`stt-${res.status}`);
    return ((await res.json()) as { text?: string }).text ?? "";
  })();
  return {
    stop: () => {
      clearTimeout(timer);
      if (rec.state === "recording") rec.stop();
    },
    result,
  };
}

/** Krótkie odpowiedzi czyta przeglądarka; dłuższe Speechify przez serwer (klucz zostaje na serwerze). */
export async function speak(text: string, csrfToken: string): Promise<void> {
  if (!text) return;
  if (text.length > 220) {
    try {
      const res = await fetch("/api/tts", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken }, body: JSON.stringify({ text }) });
      if (res.ok) {
        const url = URL.createObjectURL(await res.blob());
        const audio = new Audio(url);
        await new Promise<void>((resolve) => {
          audio.onended = () => resolve();
          audio.onerror = () => resolve();
          audio.play().catch(() => resolve());
        });
        URL.revokeObjectURL(url);
        return;
      }
    } catch {
      // dalej głos przeglądarki
    }
  }
  if (!("speechSynthesis" in window)) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = LANG;
  const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith("pl"));
  if (voice) u.voice = voice;
  await new Promise<void>((resolve) => {
    u.onend = () => resolve();
    u.onerror = () => resolve();
    synth.speak(u);
  });
}

export function stopSpeaking() {
  if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
}

/** „tak” / „nie” z krótkiej odpowiedzi głosowej. */
export function yesNo(text: string): "yes" | "no" | null {
  const t = text.toLowerCase().replace(/[.,!?]/g, " ").trim();
  if (/\b(nie|anuluj|odrzuć|stop)\b/.test(t)) return "no";
  if (/\b(tak|potwierdzam|potwierdź|zgoda|dobrze|ok|okej)\b/.test(t)) return "yes";
  return null;
}

/** Wstawienie polecenia z briefu („Proponowane działania”) do paska komend. */
export const COMMAND_EVENT = "brief:command";
export function suggestCommand(text: string) {
  window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: text }));
}
