import { type NextRequest } from "next/server";
import { z } from "zod";
import { SpeechError } from "@/lib/audio/speechify";
import { audioDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";

export const dynamic = "force-dynamic";

const SAMPLE = "Dzień dobry. Tak będzie brzmiał Twój poranny brief: dziś masz trzy spotkania, pierwsze o dziewiątej trzydzieści.";
const SAMPLE_EN = "Good morning. This is how your daily brief will sound: you have three meetings today, the first one at nine thirty.";
const body = z.object({ voiceId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), lang: z.enum(["pl", "en"]).default("pl") });

/** Krótka próbka głosu (stałe zdanie, bez danych z maili). */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"], limit: "ai" });
  if (!g.ok) return g.response;
  const deps = audioDeps(g.cfg);
  if (!deps) return jsonError(409, "audio-not-configured");
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  try {
    const { audio } = await deps.synth(parsed.data.lang === "en" ? SAMPLE_EN : SAMPLE, parsed.data.voiceId, parsed.data.lang);
    return new Response(new Uint8Array(audio), { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'" } });
  } catch (err) {
    return jsonError(502, err instanceof SpeechError ? `speechify-${err.code}` : "speechify-error");
  }
}
