import { NextResponse, type NextRequest } from "next/server";
import { audioDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return jsonError(404, "not-found");
  const b = await g.stores.briefs.get(id);
  if (!b || b.expireAt <= new Date()) return jsonError(404, "not-found");
  return NextResponse.json({ brief: { ...b, audio: b.audio ?? null }, audioConfigured: !!audioDeps(g.cfg) });
}
