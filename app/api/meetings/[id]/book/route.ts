import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { actionView } from "@/lib/commands/actions";
import { jsonError, requireSession } from "@/lib/guard";
import { proposeBooking } from "@/lib/meeting/request";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
const body = z.object({ start: z.string().datetime() });

/** Wybrany termin: oczekująca akcja (wpis w kalendarzu + mail z potwierdzeniem). */
export async function POST(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !/^[a-f0-9]{64}$/.test(id)) return jsonError(400, "bad-request");
  const now = new Date();
  const r = await proposeBooking(g.stores, { meetingId: id, start: parsed.data.start, sessionHash: g.hash, now });
  if ("error" in r) return NextResponse.json({ action: null, note: r.error });
  const rec = await g.stores.actions.get(r.actionId);
  return NextResponse.json({ action: rec ? actionView(rec, now) : null, note: null });
}
