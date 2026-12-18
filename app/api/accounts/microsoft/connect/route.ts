import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { OPTIONAL_FEATURES, type OptionalFeature } from "@/lib/accounts/connect";
import { msScopesFor, startMicrosoftConnect } from "@/lib/accounts/microsoft-connect";
import { oauthClientsFor } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";

/** Etap 4: początek podłączania konta Microsoft (Outlook). feature: dodatkowe uprawnienie przy pierwszym użyciu. */
const body = z
  .object({ loginHint: z.string().email().max(200).optional(), feature: z.enum(OPTIONAL_FEATURES as [OptionalFeature, ...OptionalFeature[]]).optional() })
  .strict();

export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const ms = oauthClientsFor(g.cfg).microsoft;
  if (!ms) return jsonError(503, "microsoft-disabled");
  const parsed = body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return jsonError(400, "bad-request");
  const hint = parsed.data.loginHint?.toLowerCase();
  const existing = hint ? (await g.stores.accounts.list()).find((a) => a.provider === "microsoft" && a.email === hint) : undefined;
  const scopes = msScopesFor(existing?.grantedScopes ?? [], parsed.data.feature ? [parsed.data.feature] : []);
  const url = await startMicrosoftConnect(g.stores.sessions, g.cfg, ms, g.hash, scopes, parsed.data.loginHint);
  log("INFO", "account.connect.start", { reason: "microsoft" });
  return NextResponse.json({ url });
}
