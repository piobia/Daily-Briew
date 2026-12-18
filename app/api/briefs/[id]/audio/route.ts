import { NextResponse, type NextRequest } from "next/server";
import { generateAudio } from "@/lib/audio/generate";
import { audioDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { quotaFor } from "@/lib/quota";
import { getHub } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Nagrywa brief (ponownie albo, z ?lang=en, wersję angielską). */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const g = await requireSession(req, { stages: ["full"], limit: "generate" });
  if (!g.ok) return g.response;
  const deps = audioDeps(g.cfg);
  if (!deps) return jsonError(409, "audio-not-configured");
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return jsonError(404, "not-found");
  const lang = req.nextUrl.searchParams.get("lang") === "en" ? "en" : "pl";
  const b = await g.stores.briefs.get(id);
  const script = lang === "en" ? b?.en?.script : b?.script;
  if (!b || b.expireAt <= new Date() || b.status !== "done" || !script) return jsonError(404, "not-found");
  const current = lang === "en" ? b.en?.audio : b.audio;
  // Nagrywanie w toku (inne żądanie): nie zaczynamy drugiego, chyba że utknęło.
  if (current?.status === "pending" && Date.now() - new Date(current.updatedAt).getTime() < 3 * 60_000) return jsonError(409, "audio-pending");
  const settings = await g.stores.settings.get();
  const audio = await generateAudio(g.stores, deps, id, lang === "en" ? settings.voiceIdEn : settings.voiceId, lang, quotaFor(getHub().global, g.uid));
  return NextResponse.json({ audio });
}
