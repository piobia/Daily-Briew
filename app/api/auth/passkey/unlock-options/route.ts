import { NextResponse, type NextRequest } from "next/server";
import { authenticationOptions, currentPasskeys } from "@/lib/auth/passkey";
import { getConfig } from "@/lib/config";
import { ipLimited, jsonError } from "@/lib/guard";
import { withSessionCookie } from "@/lib/http";
import { isSameOriginRequest } from "@/lib/security/origin";
import { createSession } from "@/lib/session";
import { getHub } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * Logowanie samym passkeyem (odcisk palca / PIN) na urządzeniu, które już ma passkey.
 * Tworzy krótką sesję wstępną z wyzwaniem WebAuthn; pełna sesja powstaje dopiero po weryfikacji.
 */
export async function POST(req: NextRequest) {
  const cfg = getConfig();
  if (!isSameOriginRequest(req.headers, cfg.appOrigin)) return jsonError(403, "bad-origin");
  const limited = await ipLimited(req);
  if (limited) return limited;
  // Użytkownik jeszcze nieznany: wspólna lista passkeyów. Właściciela wskaże dopiero zweryfikowany passkey.
  const stores = getHub().global;
  if ((await currentPasskeys(stores, cfg)).length === 0) return jsonError(409, "no-passkey");
  const s = await createSession(stores.sessions, cfg, { stage: "pre", oauth: null });
  const options = await authenticationOptions(stores, cfg, s.hash, new Date(), { discoverable: true });
  return withSessionCookie(NextResponse.json(options, { headers: { "Cache-Control": "private, no-store" } }), cfg, s.id, cfg.preAuthMs);
}
