import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { NeedsReconnectError } from "@/lib/accounts/access";
import { dataDeps } from "@/lib/deps";
import { openAccount } from "@/lib/providers";
import { ProviderApiError } from "@/lib/providers/types";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";

export const dynamic = "force-dynamic";
const body = z.object({ accountId: z.string().min(1).max(200), calendarId: z.string().min(1).max(300), eventId: z.string().min(1).max(300), response: z.enum(["accepted", "declined"]) });

/** Akceptuję / Odrzucam zaproszenie z Kalendarza Google (tylko moje konto i mój kalendarz). */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const { accountId, calendarId, eventId, response } = parsed.data;
  const account = await g.stores.accounts.get(accountId);
  if (!account || !account.calendars.some((c) => c.id === calendarId)) return jsonError(404, "not-found");
  try {
    const data = dataDeps(g.cfg, g.stores);
    const { calendar } = await openAccount(data, account);
    const ok = await calendar.respondToEvent(calendarId, eventId, response);
    if (!ok) return NextResponse.json({ note: "Nie jesteś na liście gości tego wydarzenia." });
    return NextResponse.json({ note: null });
  } catch (e) {
    if (e instanceof NeedsReconnectError) return NextResponse.json({ note: `Konto „${account.label}” trzeba podłączyć ponownie.` });
    if (e instanceof ProviderApiError && (e.status === 404 || e.status === 410)) return NextResponse.json({ note: "Tego wydarzenia już nie ma." });
    log("ERROR", "invite.google-respond.error", errorFields(e));
    return jsonError(502, "respond-failed");
  }
}
