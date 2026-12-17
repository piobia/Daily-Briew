import { NextResponse, type NextRequest } from "next/server";
import { dataDeps, pushSender } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { organizerSuggestions } from "@/lib/meeting/invites";
import { getHub } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 30;
type Ctx = { params: Promise<{ id: string }> };

/** Wolne godziny organizatora dla zaproszonego (bez szczegółów jego kalendarza). */
export async function GET(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  if (!/^[a-f0-9]{32}$/.test(id) || !g.uid) return jsonError(400, "bad-request");
  try {
    const slots = await organizerSuggestions({ hub: getHub(), push: pushSender(g.cfg), dataFor: (s) => dataDeps(g.cfg, s), now: new Date() }, { uid: g.uid, stores: g.stores }, id);
    return NextResponse.json({ slots }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    log("WARNING", "invite.slots.error", errorFields(e));
    return NextResponse.json({ slots: [] });
  }
}
