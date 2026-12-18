import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { applyMailEventOp, MailEventError } from "@/lib/meeting/mail-events";

export const dynamic = "force-dynamic";

const iso = z.string().max(40).refine((s) => !Number.isNaN(new Date(s).getTime()));
const body = z.discriminatedUnion("op", [
  z.object({ op: z.literal("skip") }),
  z.object({
    op: z.literal("add"),
    title: z.string().trim().min(1).max(120).optional(),
    start: iso.optional(),
    end: iso.optional(),
    allDay: z.boolean().optional(),
    accountId: z.string().min(1).max(200).optional(),
  }),
]);

/** Dodaj do kalendarza albo Pomiń. Zapis w kalendarzu wyłącznie tutaj, po dotknięciu przycisku. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  if (!/^[a-f0-9]{32}$/.test(id)) return jsonError(404, "not-found");
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  try {
    await applyMailEventOp({ stores: g.stores, data: dataDeps(g.cfg, g.stores), now: new Date() }, id, parsed.data);
    return NextResponse.json({ note: null });
  } catch (e) {
    if (e instanceof MailEventError) return NextResponse.json({ note: e.note });
    log("ERROR", "mail-events.op.error", errorFields(e));
    return jsonError(502, "op-failed");
  }
}
