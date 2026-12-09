import { NextResponse, type NextRequest } from "next/server";
import { transcriber } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { MAX_AUDIO_BYTES, SttError, type SttMime } from "@/lib/speech/stt";

export const dynamic = "force-dynamic";

const MIMES: SttMime[] = ["audio/webm", "audio/ogg", "audio/mp4"];

/** Zapasowe rozpoznawanie mowy (gdy przeglądarka nie umie po polsku na urządzeniu). Nagranie nie jest zapisywane. */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"], limit: "ai" });
  if (!g.ok) return g.response;
  const t = transcriber(g.cfg);
  if (!t) return jsonError(409, "stt-not-configured");
  const mime = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() as SttMime;
  if (!MIMES.includes(mime)) return jsonError(415, "unsupported-media-type");
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_AUDIO_BYTES) return jsonError(413, "too-long");
  const audio = Buffer.from(await req.arrayBuffer());
  if (!audio.length) return jsonError(400, "empty");
  if (audio.length > MAX_AUDIO_BYTES) return jsonError(413, "too-long");
  try {
    const r = await t(audio, mime);
    log("INFO", "stt.done", { reason: r.model, count: r.text.length });
    return NextResponse.json({ text: r.text }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    log("WARNING", "stt.error", errorFields(err));
    return jsonError(err instanceof SttError && err.code === "too-long" ? 413 : 502, err instanceof SttError ? err.message : "stt-error");
  }
}
