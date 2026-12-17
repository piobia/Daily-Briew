import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { confirmAction } from "@/lib/commands/actions";
import { actionExecutor } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const body = z.object({ step: z.number().int().min(0).max(1) });

/** Jedyne miejsce, w którym akcja jest wykonywana (sesja + CSRF + transakcja). */
export async function POST(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const r = await confirmAction(g.stores, actionExecutor(g.cfg, g.stores, g.uid), { id, sessionHash: g.hash, step: parsed.data.step, now: new Date() });
  if (!r.ok) return jsonError(r.status, r.error);
  log("INFO", "action.confirm", { reason: r.state, stage: r.action.tool });
  return NextResponse.json(r, { headers: { "Cache-Control": "private, no-store" } });
}
