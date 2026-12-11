import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { actionView } from "@/lib/commands/actions";
import { dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { proposeReschedule } from "@/lib/meeting/manage";

export const dynamic = "force-dynamic";
export const maxDuration = 30;
type Ctx = { params: Promise<{ id: string }> };
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const body = z.object({ days: z.number().int().min(1).max(366).optional(), dayStart: hhmm.optional(), dayEnd: hhmm.optional() });

/** „Przełóż”: nowa prośba o termin do tej samej osoby (wysyłka po potwierdzeniu). */
export async function POST(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !/^[a-f0-9]{64}$/.test(id)) return jsonError(400, "bad-request");
  const now = new Date();
  try {
    const r = await proposeReschedule({ stores: g.stores, data: dataDeps(g.cfg, g.stores) }, { meetingId: id, ...parsed.data, appOrigin: g.cfg.appOrigin, sessionHash: g.hash, conversationId: "", now });
    if ("error" in r) return NextResponse.json({ action: null, note: r.error });
    const rec = await g.stores.actions.get(r.actionId);
    return NextResponse.json({ action: rec ? actionView(rec, now) : null, note: null });
  } catch (err) {
    log("ERROR", "meeting.reschedule.error", errorFields(err));
    return jsonError(502, "meeting-failed");
  }
}
