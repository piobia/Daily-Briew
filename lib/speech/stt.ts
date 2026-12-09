import { GoogleAuth } from "google-auth-library";

/**
 * Rozpoznawanie mowy w Twoim projekcie GCP (Speech-to-Text v2), używane tylko,
 * gdy przeglądarka nie umie rozpoznawać po polsku na urządzeniu. Nagranie nie
 * jest nigdzie zapisywane, a transkrypcja nie trafia do logów.
 */
export const MAX_AUDIO_BYTES = 2_000_000; // ~30 s Opus z zapasem; limit API to 10 MB i 60 s
export const LANGUAGE = "pl-PL";

/** Kolejność prób: chirp_3 w UE, potem starsze modele. Pierwszy działający zostaje zapamiętany. */
export const CANDIDATES = [
  { location: "eu", model: "chirp_3" },
  { location: "europe-west4", model: "chirp_2" },
  { location: "eu", model: "long" },
] as const satisfies readonly { location: string; model: string }[];
export type Candidate = { location: string; model: string };

export type SttMime = "audio/webm" | "audio/ogg" | "audio/mp4";

export class SttError extends Error {
  constructor(readonly code: "unsupported" | "auth" | "too-long" | "unavailable" | "bad-audio") {
    super(`stt-${code}`);
    this.name = "SttError";
  }
}

export type Transcribe = (audio: Buffer, mime: SttMime) => Promise<{ text: string; model: string }>;

export function endpoint(project: string, c: Candidate): string {
  const host = c.location === "global" ? "speech.googleapis.com" : `${c.location}-speech.googleapis.com`;
  return `https://${host}/v2/projects/${encodeURIComponent(project)}/locations/${c.location}/recognizers/_:recognize`;
}

export function requestBody(audio: Buffer, mime: SttMime, c: Candidate) {
  // WebM i Ogg z MediaRecorder to Opus 48 kHz: podajemy kodowanie wprost. MP4 (Safari): autodetekcja.
  const decoding =
    mime === "audio/webm"
      ? { explicitDecodingConfig: { encoding: "WEBM_OPUS", sampleRateHertz: 48000, audioChannelCount: 1 } }
      : mime === "audio/ogg"
        ? { explicitDecodingConfig: { encoding: "OGG_OPUS", sampleRateHertz: 48000, audioChannelCount: 1 } }
        : { autoDecodingConfig: {} };
  return {
    config: { ...decoding, languageCodes: [LANGUAGE], model: c.model, features: { enableAutomaticPunctuation: true } },
    content: audio.toString("base64"),
  };
}

type RecognizeResponse = { results?: { alternatives?: { transcript?: string }[] }[] };

export function transcriptOf(r: RecognizeResponse): string {
  return (r.results ?? [])
    .map((x) => x.alternatives?.[0]?.transcript ?? "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function googleTranscribe(
  project: string,
  fetcher: typeof fetch = fetch,
  auth: { getAccessToken(): Promise<string | null | undefined> } = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] }),
): Transcribe {
  let working: Candidate | null = null;
  return async (audio, mime) => {
    if (audio.length > MAX_AUDIO_BYTES) throw new SttError("too-long");
    const token = await auth.getAccessToken();
    if (!token) throw new SttError("auth");
    const order = working ? [working] : [...CANDIDATES];
    for (const c of order) {
      const res = await fetcher(endpoint(project, c), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(requestBody(audio, mime, c)),
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) {
        working = c;
        return { text: transcriptOf((await res.json()) as RecognizeResponse), model: c.model };
      }
      // 400/404: ten model albo region nie obsługuje polskiego (albo formatu); próbujemy następnego.
      if (res.status === 400 || res.status === 404) {
        if (working) {
          working = null;
          throw new SttError("bad-audio");
        }
        continue;
      }
      if (res.status === 401 || res.status === 403) throw new SttError("auth");
      throw new SttError("unavailable");
    }
    throw new SttError("unsupported");
  };
}
