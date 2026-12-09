import { NextResponse, type NextRequest } from "next/server";
import { actionView, getActionFor } from "@/lib/commands/actions";
import { jsonError, requireSession } from "@/lib/guard";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  const r = await getActionFor(g.stores, id, g.hash);
  if (!r) return jsonError(404, "not-found");
  return NextResponse.json({ action: actionView(r, new Date()) }, { headers: { "Cache-Control": "private, no-store" } });
}
