import { NextResponse, type NextRequest } from "next/server";
import { listPolishVoices, type Voice } from "@/lib/audio/speechify";
import { jsonError, requireSession } from "@/lib/guard";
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
      cache = { at: Date.now(), voices: await listPolishVoices(g.cfg.speechifyApiKey, g.cfg.speechifyBaseUrl) };
    } catch (err) {
      log("WARNING", "audio.voices-error", errorFields(err));
      return jsonError(502, "voices-unavailable");
    }
  }
  return NextResponse.json({ configured: true, voices: cache.voices });
}
