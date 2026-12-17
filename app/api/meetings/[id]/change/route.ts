import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { decideMeetingChange } from "@/lib/meeting/manage";

export const dynamic = "force-dynamic";
export const maxDuration = 30;
type Ctx = { params: Promise<{ id: string }> };
const body = z.object({ op: z.enum(["approve", "keep"]) });

/** Prośba o inny termin od osoby z linku: Zatwierdź zmianę albo Zostaw obecny termin. */
export async function POST(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !/^[a-f0-9]{64}$/.test(id)) return jsonError(400, "bad-request");
  try {
    const r = await decideMeetingChange(g.stores, dataDeps(g.cfg, g.stores), { id, op: parsed.data.op, now: new Date() });
    return NextResponse.json("error" in r ? { ok: false, note: r.error } : { ok: true, note: r.note });
  } catch (e) {
    log("ERROR", "meeting.change.error", errorFields(e));
    return jsonError(502, "change-failed");
  }
}
