import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { OPTIONAL_FEATURES, scopesFor, startConnect, type OptionalFeature } from "@/lib/accounts/connect";
import { jsonError, requireSession } from "@/lib/guard";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";

/** feature: dodatkowe uprawnienie włączane przy pierwszym użyciu (wersje robocze, kosz, wysyłka zaproszeń). */
const body = z
  .object({ loginHint: z.string().email().max(200).optional(), feature: z.enum(OPTIONAL_FEATURES as [OptionalFeature, ...OptionalFeature[]]).optional() })
  .strict();

export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const parsed = body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return jsonError(400, "bad-request");
  const hint = parsed.data.loginHint?.toLowerCase();
  const existing = hint ? (await g.stores.accounts.list()).find((a) => a.email === hint) : undefined;
  const scopes = scopesFor(existing?.grantedScopes ?? [], parsed.data.feature ? [parsed.data.feature] : []);
  const url = await startConnect(g.stores.sessions, g.cfg, g.hash, parsed.data.loginHint, new Date(), scopes);
  log("INFO", "account.connect.start");
  return NextResponse.json({ url });
}
