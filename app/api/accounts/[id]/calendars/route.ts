import { NextResponse, type NextRequest } from "next/server";
import { NeedsReconnectError } from "@/lib/accounts/access";
import { dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { openAccount } from "@/lib/providers";

export const dynamic = "force-dynamic";

/** Odświeża listę kalendarzy z Google, zachowując dotychczasowy wybór. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  const account = await g.stores.accounts.get(id);
  if (!account) return jsonError(404, "not-found");
  const deps = dataDeps(g.cfg, g.stores);
  try {
    const { calendar } = await openAccount(deps, account);
    const list = await calendar.listCalendars();
    const prev = new Map(account.calendars.map((c) => [c.id, c.selected]));
    const calendars = list.map((c) => ({ id: c.id, name: c.name, primary: c.primary, selected: prev.get(c.id) ?? false }));
    await g.stores.accounts.update(id, { calendars, updatedAt: new Date() });
    return NextResponse.json({ calendars });
  } catch (err) {
    if (err instanceof NeedsReconnectError) return jsonError(409, "needs-reconnect");
    log("WARNING", "account.calendars.error", errorFields(err));
    return jsonError(502, "google-error");
  }
}
