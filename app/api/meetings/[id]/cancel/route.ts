import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { actionView } from "@/lib/commands/actions";
import { jsonError, requireSession } from "@/lib/guard";
import { MAX_MAIL_BODY, proposeCancel } from "@/lib/meeting/manage";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
const body = z.object({ notify: z.boolean(), body: z.string().max(MAX_MAIL_BODY + 500).nullable().optional() });

/** Odwołanie prośby albo umówionego spotkania: oczekująca akcja, mail (opcjonalny) dopiero po potwierdzeniu. */
export async function POST(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !/^[a-f0-9]{64}$/.test(id)) return jsonError(400, "bad-request");
  const now = new Date();
  const r = await proposeCancel(g.stores, { meetingId: id, notify: parsed.data.notify, body: parsed.data.body, sessionHash: g.hash, conversationId: "", now });
  if ("error" in r) return NextResponse.json({ action: null, note: r.error });
  const rec = await g.stores.actions.get(r.actionId);
  return NextResponse.json({ action: rec ? actionView(rec, now) : null, note: null });
}
