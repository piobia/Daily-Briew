import { NextResponse, type NextRequest } from "next/server";
import { NeedsReconnectError } from "@/lib/accounts/access";
import { isExcluded } from "@/lib/data/filters";
import { dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { openAccount } from "@/lib/providers";
import { PROVIDER_ID_RE, ProviderApiError } from "@/lib/providers/types";

export const dynamic = "force-dynamic";

/**
 * Treść jednego maila do podglądu w aplikacji (tylko dla Ciebie, nic nie idzie do usług zewnętrznych).
 * Maile wykluczone i konta „tylko metadane” nie pokazują treści.
 */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"], limit: "ai" });
  if (!g.ok) return g.response;
  const accountId = req.nextUrl.searchParams.get("konto") ?? "";
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(accountId) || !PROVIDER_ID_RE.test(id)) return jsonError(400, "bad-request");
  const account = await g.stores.accounts.get(accountId);
  if (!account) return jsonError(404, "not-found");
  if (account.metadataOnly) return jsonError(403, "metadata-only");
  try {
    const deps = dataDeps(g.cfg, g.stores);
    const { mail } = await openAccount(deps, account);
    const [settings, labels, msg] = await Promise.all([g.stores.settings.get(), mail.listLabels(), mail.getMessageWithText(id)]);
    if (isExcluded(msg, settings.exclusions, new Map(labels.map((l) => [l.id, l.name])))) return jsonError(403, "excluded");
    return NextResponse.json({ text: msg.text ?? "" }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    if (err instanceof NeedsReconnectError) return jsonError(409, "needs-reconnect");
    if (err instanceof ProviderApiError) return jsonError(err.status === 404 ? 404 : 502, "google-error");
    log("ERROR", "preview-mail.error", errorFields(err));
    return jsonError(500, "failed");
  }
}
