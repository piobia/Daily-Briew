import { NextResponse, type NextRequest } from "next/server";
import { NeedsReconnectError } from "@/lib/accounts/access";
import { dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { openAccount } from "@/lib/providers";

export const dynamic = "force-dynamic";

/** Etykiety użytkownika z Gmaila (do wyboru w ustawieniach konta). */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  const account = await g.stores.accounts.get(id);
  if (!account) return jsonError(404, "not-found");
  const deps = dataDeps(g.cfg, g.stores);
  try {
    const { mail } = await openAccount(deps, account);
    const labels = mail.capabilities.labels ? await mail.listLabels() : [];
    const names = labels.filter((l) => l.type === "user").map((l) => l.name).sort((a, b) => a.localeCompare(b, "pl"));
    return NextResponse.json({ labels: names });
  } catch (err) {
    if (err instanceof NeedsReconnectError) return jsonError(409, "needs-reconnect");
    log("WARNING", "account.labels.error", errorFields(err));
    return jsonError(502, "google-error");
  }
}
