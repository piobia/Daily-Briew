import { type NextRequest } from "next/server";
import { partName } from "@/lib/audio/storage";
import { audioStorage } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";

export const dynamic = "force-dynamic";

/** Fragment nagrania briefu (MP3) z obsługą Range, żeby dało się przewijać. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string; part: string }> }) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id, part } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !/^\d{1,3}$/.test(part)) return jsonError(404, "not-found");
  const lang = req.nextUrl.searchParams.get("lang") === "en" ? "en" : "pl";
  const b = await g.stores.briefs.get(id);
  const index = Number(part);
  const audio = lang === "en" ? b?.en?.audio : b?.audio;
  if (!b || b.expireAt <= new Date() || audio?.status !== "ready" || index >= audio.parts.length) return jsonError(404, "not-found");
  const storage = audioStorage(g.cfg);
  if (!storage) return jsonError(404, "not-found");
  const r = await storage.read(partName(id, index, lang), req.headers.get("range"));
  if (r.status === 404) return jsonError(404, "audio-expired");
  return new Response(r.body, {
    status: r.status,
    headers: { ...r.headers, "Cache-Control": "private, max-age=86400", "Content-Security-Policy": "default-src 'none'", "Content-Disposition": "inline" },
  });
}
