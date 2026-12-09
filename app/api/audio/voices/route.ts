import { NextResponse, type NextRequest } from "next/server";
import { ENGLISH_STAFF_PICKS, listPolishVoices, mergeVoices, POLISH_STAFF_PICKS, type Voice } from "@/lib/audio/speechify";
import { requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";

export const dynamic = "force-dynamic";

const cache: Record<"pl" | "en", { at: number; voices: Voice[] } | null> = { pl: null, en: null };

/** Głosy Speechify: polskie albo (?lang=en) angielskie; lista z API trzymana godzinę w pamięci. */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  if (!g.cfg.speechifyApiKey) return NextResponse.json({ configured: false, voices: [] });
  const lang = req.nextUrl.searchParams.get("lang") === "en" ? "en" : "pl";
  const picks = lang === "en" ? ENGLISH_STAFF_PICKS : POLISH_STAFF_PICKS;
  const c = cache[lang];
  if (!c || Date.now() - c.at > 3600_000) {
    try {
      const fromApi = await listPolishVoices(g.cfg.speechifyApiKey, g.cfg.speechifyBaseUrl, fetch, lang);
      log("INFO", "audio.voices", { count: fromApi.length });
      cache[lang] = { at: Date.now(), voices: mergeVoices(fromApi, picks) };
    } catch (err) {
      // Lista z API niedostępna: zostają głosy polecane (bez zapisu w pamięci, spróbujemy przy następnym wejściu).
      log("WARNING", "audio.voices-error", errorFields(err));
      return NextResponse.json({ configured: true, voices: picks });
    }
  }
  return NextResponse.json({ configured: true, voices: cache[lang]!.voices });
}
