import { NextResponse, type NextRequest } from "next/server";
import { verifyAuthentication } from "@/lib/auth/passkey";
import { jsonError, requireSession } from "@/lib/guard";
import { withSessionCookie } from "@/lib/http";
import { errorFields, log } from "@/lib/log";

export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["google"], limit: "auth" });
  if (!g.ok) return g.response;
  const body = (await req.json().catch(() => null)) as { response?: unknown } | null;
  if (!body?.response) return jsonError(400, "bad-request");
  try {
    const r = await verifyAuthentication(g.stores, g.cfg, g.hash, g.session, body.response as never);
    if (!r.ok) return jsonError(400, "verification-failed");
    log("INFO", "login.passkey.ok");
    return withSessionCookie(NextResponse.json({ ok: true }), g.cfg, r.cookieId);
  } catch (err) {
    log("WARNING", "passkey.login.error", errorFields(err));
    return jsonError(400, "verification-failed");
  }
}
