import { NextResponse, type NextRequest } from "next/server";
import { listPolishVoices, mergeVoices, POLISH_STAFF_PICKS, type Voice } from "@/lib/audio/speechify";
import { requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";

export const dynamic = "force-dynamic";

let cache: { at: number; voices: Voice[] } | null = null;

/** Polskie głosy Speechify (lista z API, trzymana godzinę w pamięci). */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  if (!g.cfg.speechifyApiKey) return NextResponse.json({ configured: false, voices: [] });
  if (!cache || Date.now() - cache.at > 3600_000) {
    try {
      const fromApi = await listPolishVoices(g.cfg.speechifyApiKey, g.cfg.speechifyBaseUrl);
      log("INFO", "audio.voices", { count: fromApi.length });
      cache = { at: Date.now(), voices: mergeVoices(fromApi) };
    } catch (err) {
      // Lista z API niedostępna: zostają głosy polecane (bez zapisu w pamięci, spróbujemy przy następnym wejściu).
      log("WARNING", "audio.voices-error", errorFields(err));
      return NextResponse.json({ configured: true, voices: POLISH_STAFF_PICKS });
    }
  }
  return NextResponse.json({ configured: true, voices: cache.voices });
}
