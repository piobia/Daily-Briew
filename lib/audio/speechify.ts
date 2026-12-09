/**
 * Klient Speechify (POST /v1/audio/speech). Klucz zostaje na serwerze: przeglądarka
 * dostaje tylko gotowe pliki MP3 przez naszą aplikację.
 */

/** Limit jednego żądania to 2000 znaków mówionych; zostawiamy zapas. */
export const MAX_CHARS = 1800;
export const SPEECH_MODEL = "simba-3.5";
export const LANGUAGE = "pl-PL";
export const LANGUAGES = { pl: "pl-PL", en: "en-US" } as const;

export class SpeechError extends Error {
  constructor(
    readonly code: "auth" | "payment" | "bad-request" | "rate-limit" | "unavailable",
    readonly status: number,
  ) {
    super(`speechify-${code}`);
    this.name = "SpeechError";
  }
}

export type Synth = (text: string, voiceId: string, lang?: keyof typeof LANGUAGES) => Promise<{ audio: Buffer; chars: number }>;
export type Voice = { id: string; name: string; gender: string };

type Fetcher = typeof fetch;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function codeFor(status: number): SpeechError["code"] {
  if (status === 401 || status === 403) return "auth";
  if (status === 402) return "payment";
  if (status === 429) return "rate-limit";
  if (status >= 400 && status < 500) return "bad-request";
  return "unavailable";
}

export function speechifySynth(apiKey: string, baseUrl: string, fetcher: Fetcher = fetch, retryDelayMs = 2000): Synth {
  return async (text, voiceId, lang = "pl") => {
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await fetcher(`${baseUrl}/v1/audio/speech`, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ input: text, voice_id: voiceId, audio_format: "mp3", model: SPEECH_MODEL, language: LANGUAGES[lang] }),
          signal: AbortSignal.timeout(60_000),
        });
      } catch {
        res = new Response(null, { status: 599 });
      }
      if (res.ok) {
        const j = (await res.json()) as { audio_data?: unknown; billable_characters_count?: unknown };
        if (typeof j.audio_data !== "string" || !j.audio_data) throw new SpeechError("unavailable", 200);
        return { audio: Buffer.from(j.audio_data, "base64"), chars: typeof j.billable_characters_count === "number" ? j.billable_characters_count : text.length };
      }
      // Ponawiamy raz przy limicie i błędach serwera; treści błędu nie czytamy ani nie logujemy.
      const retriable = res.status === 429 || res.status >= 500;
      if (!retriable || attempt >= 1) throw new SpeechError(codeFor(res.status), res.status);
      const after = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 10_000) : retryDelayMs);
    }
  };
}

/** Polskie głosy polecane przez Speechify: pokazujemy je zawsze, nawet gdy lista z API się nie wczyta. */
export const POLISH_STAFF_PICKS: Voice[] = [
  { id: "kajetan", name: "Kajetan", gender: "male" },
  { id: "iga", name: "Iga", gender: "female" },
  { id: "tymon", name: "Tymon", gender: "male" },
  { id: "jagna", name: "Jagna", gender: "female" },
];

/** Angielski głos domyślny (pokazywany zawsze, nawet gdy lista z API się nie wczyta). */
export const ENGLISH_STAFF_PICKS: Voice[] = [{ id: "george", name: "George", gender: "male" }];

/** Polskie głosy: najpierw polecane, potem reszta z API (bez duplikatów). */
export function mergeVoices(fromApi: Voice[], picks: Voice[] = POLISH_STAFF_PICKS): Voice[] {
  const seen = new Set<string>();
  return [...picks, ...fromApi].filter((v) => !seen.has(v.id) && (seen.add(v.id), true));
}

/** Głosy z API Speechify o polskim locale (wszystkie działają na simba-3.5). */
export async function listPolishVoices(apiKey: string, baseUrl: string, fetcher: Fetcher = fetch, locale = "pl"): Promise<Voice[]> {
  const out: Voice[] = [];
  let cursor = "";
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({ locale, limit: "200" });
    if (cursor) q.set("cursor", cursor);
    const res = await fetcher(`${baseUrl}/v1/voices?${q}`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new SpeechError(codeFor(res.status), res.status);
    const j = (await res.json()) as { voices?: { id?: string; display_name?: string; gender?: string; staff_pick_rank?: number | null }[]; has_more?: boolean; next_cursor?: string };
    for (const v of j.voices ?? []) {
      if (typeof v.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v.id)) {
        out.push({ id: v.id, name: String(v.display_name ?? v.id).slice(0, 60), gender: String(v.gender ?? "not_specified") });
      }
    }
    if (!j.has_more || !j.next_cursor) break;
    cursor = j.next_cursor;
  }
  return out;
}
