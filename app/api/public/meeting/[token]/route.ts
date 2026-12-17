import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getConfig } from "@/lib/config";
import { pushSender } from "@/lib/deps";
import { jsonError, publicLimited } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { answerMeeting } from "@/lib/meeting/request";
import { sendToAll } from "@/lib/push";
import { isSameOriginRequest } from "@/lib/security/origin";
import { getHub } from "@/lib/store";
import { storesForMeetingToken } from "@/lib/meeting/public-stores";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ token: string }> };
const body = z.object({ picked: z.array(z.string().datetime()).min(1).max(1000), note: z.string().max(300).nullish() });

/**
 * Odpowiedź osoby zaproszonej (bez logowania). Dostęp daje wyłącznie token z linku.
 * Przyjmujemy tylko terminy z listy propozycji. Powiadomienie nie zawiera adresu ani tytułu.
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
  const m = await answerMeeting(stores, { token, picked: parsed.data.picked, note: parsed.data.note ?? null, now: new Date() });
  if (!m) return jsonError(404, "not-found");
  const push = pushSender(cfg);
  if (push) {
    try {
      await sendToAll(stores.push, push, { title: "Odpowiedź na prośbę o termin", body: "Ktoś wybrał pasujące godziny. Wybierz termin spotkania.", url: "/?widok=spotkanie", tag: "meeting", actions: false });
    } catch (err) {
      log("WARNING", "meeting.push.error", errorFields(err));
    }
  }
  log("INFO", "meeting.answered", { count: m.picked.length });
  return NextResponse.json({ ok: true });
}
