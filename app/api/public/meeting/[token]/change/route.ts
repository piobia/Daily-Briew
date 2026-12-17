import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getConfig } from "@/lib/config";
import { pushSender } from "@/lib/deps";
import { jsonError, publicLimited } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { storesForMeetingToken } from "@/lib/meeting/public-stores";
import { requestMeetingChange } from "@/lib/meeting/request";
import { sendToAll } from "@/lib/push";
import { isSameOriginRequest } from "@/lib/security/origin";
import { getHub } from "@/lib/store";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ token: string }> };
const body = z.object({ start: z.string().datetime(), note: z.string().max(300).nullish() });

/**
 * „Poproś o inny termin” na stronie z linku (bez logowania). Tylko termin z listy propozycji;
 * kalendarz zmienia się dopiero, gdy organizator zatwierdzi. Powiadomienie bez adresu i tytułu.
 */
export async function POST(req: NextRequest, ctx: Ctx) {
  const cfg = getConfig();
  if (!isSameOriginRequest(req.headers, cfg.appOrigin)) return jsonError(403, "bad-origin");
  const { token } = await ctx.params;
  const limited = await publicLimited(req, token);
  if (limited) return limited;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const stores = await storesForMeetingToken(getHub(), cfg, token);
  if (!stores) return jsonError(404, "not-found");
  const m = await requestMeetingChange(stores, { token, start: parsed.data.start, note: parsed.data.note ?? null, now: new Date() });
  if (!m) return jsonError(404, "not-found");
  const push = pushSender(cfg);
  if (push) {
    try {
      await sendToAll(stores.push, push, { title: "Prośba o zmianę terminu", body: "Zaproszona osoba prosi o inny termin. Zatwierdź albo zostaw obecny.", url: "/?spotkania=organizuje", tag: "meeting-change", actions: false });
    } catch (err) {
      log("WARNING", "meeting.push.error", errorFields(err));
    }
  }
  log("INFO", "meeting.change-requested");
  return NextResponse.json({ ok: true });
}
