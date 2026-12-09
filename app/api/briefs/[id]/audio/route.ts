import { NextResponse, type NextRequest } from "next/server";
import { generateAudio } from "@/lib/audio/generate";
import { audioDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Nagrywa brief ponownie (gdy nagranie się nie udało albo wygasło). */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const deps = audioDeps(g.cfg);
  if (!deps) return jsonError(409, "audio-not-configured");
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return jsonError(404, "not-found");
  const b = await g.stores.briefs.get(id);
  if (!b || b.expireAt <= new Date() || b.status !== "done" || !b.script) return jsonError(404, "not-found");
  // Nagrywanie w toku (inne żądanie): nie zaczynamy drugiego, chyba że utknęło.
  if (b.audio?.status === "pending" && Date.now() - new Date(b.audio.updatedAt).getTime() < 3 * 60_000) return jsonError(409, "audio-pending");
  const settings = await g.stores.settings.get();
  const audio = await generateAudio(g.stores, deps, id, settings.voiceId);
  return NextResponse.json({ audio });
}
