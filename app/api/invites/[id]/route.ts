import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { dataDeps, pushSender } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { applyInviteOp, InviteError, inviteView, MAX_NOTE } from "@/lib/meeting/invites";
import { getHub } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 30;
type Ctx = { params: Promise<{ id: string }> };

const note = z.string().max(MAX_NOTE + 50).nullish();
const iso = z.string().datetime();
const body = z.discriminatedUnion("op", [
  z.object({ op: z.literal("confirm") }),
  z.object({ op: z.literal("decline"), note }),
  z.object({ op: z.literal("request_change"), start: iso, end: iso.nullish(), note }),
  z.object({ op: z.literal("withdraw_change") }),
  z.object({ op: z.literal("approve_change") }),
  z.object({ op: z.literal("keep") }),
  z.object({ op: z.literal("reschedule"), start: iso, end: iso.nullish() }),
  z.object({ op: z.literal("cancel") }),
]);

/** Zmiana zaproszenia: rola (organizator / zaproszony) i stan sprawdza serwer. */
export async function POST(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !/^[a-f0-9]{32}$/.test(id) || !g.uid) return jsonError(400, "bad-request");
  const now = new Date();
  try {
    const r = await applyInviteOp({ hub: getHub(), push: pushSender(g.cfg), dataFor: (s) => dataDeps(g.cfg, s), now }, { uid: g.uid, stores: g.stores }, id, parsed.data);
    return NextResponse.json({ invite: inviteView(r, now), note: null });
  } catch (e) {
    if (e instanceof InviteError) return NextResponse.json({ invite: null, note: e.message });
    log("ERROR", "invite.op.error", errorFields(e));
    return jsonError(502, "invite-failed");
  }
}
