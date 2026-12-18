import { type NextRequest } from "next/server";
import { z } from "zod";
import { MAX_CHARS, SpeechError } from "@/lib/audio/speechify";
import { audioDeps } from "@/lib/deps";
import { normalizeScript } from "@/lib/brief/speech";
import { jsonError, requireSession } from "@/lib/guard";
import { audioSecondsFor, quotaFor } from "@/lib/quota";
import { getHub } from "@/lib/store";

export const dynamic = "force-dynamic";

const body = z.object({ text: z.string().trim().min(1).max(MAX_CHARS) });

/** Dłuższa odpowiedź asystenta głosem Speechify. Klucz zostaje na serwerze. */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"], limit: "ai" });
  if (!g.ok) return g.response;
  const deps = audioDeps(g.cfg);
  if (!deps) return jsonError(409, "audio-not-configured");
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  if (!(await quotaFor(getHub().global, g.uid).take("audioSeconds", audioSecondsFor(parsed.data.text.length)))) return jsonError(429, "daily-limit");
  const settings = await g.stores.settings.get();
  try {
    // Godziny i daty cyframi (gdyby model je tak napisał) lektor dostaje słowami, jak w briefie.
    const text = normalizeScript(parsed.data.text) || parsed.data.text;
    const { audio } = await deps.synth(text, settings.voiceId);
    return new Response(new Uint8Array(audio), {
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, no-store", "Content-Security-Policy": "default-src 'none'" },
    });
  } catch (err) {
    return jsonError(502, err instanceof SpeechError ? `speechify-${err.code}` : "speechify-error");
  }
}
