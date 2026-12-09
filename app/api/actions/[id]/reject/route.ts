import { NextResponse, type NextRequest } from "next/server";
import { rejectAction } from "@/lib/commands/actions";
import { jsonError, requireSession } from "@/lib/guard";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  const r = await rejectAction(g.stores, { id, sessionHash: g.hash, now: new Date() });
  if (!r.ok) return jsonError(r.status, r.error);
  return NextResponse.json(r, { headers: { "Cache-Control": "private, no-store" } });
}
