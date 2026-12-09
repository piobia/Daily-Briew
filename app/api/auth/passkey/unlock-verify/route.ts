import { NextResponse, type NextRequest } from "next/server";
import { verifyAuthentication } from "@/lib/auth/passkey";
import { jsonError, requireSession } from "@/lib/guard";
import { withSessionCookie } from "@/lib/http";
import { errorFields, log } from "@/lib/log";
import { isSameOriginRequest } from "@/lib/security/origin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  // Sesja wstępna nie ma jeszcze tokenu CSRF po stronie przeglądarki: sprawdzamy sam Origin.
  const g = await requireSession(req, { stages: ["pre"], csrf: false, limit: "auth" });
  if (!g.ok) return g.response;
  if (!isSameOriginRequest(req.headers, g.cfg.appOrigin)) return jsonError(403, "bad-origin");
  if (g.session.oauth) return jsonError(403, "forbidden");
  const body = (await req.json().catch(() => null)) as { response?: unknown } | null;
  if (!body?.response) return jsonError(400, "bad-request");
  try {
    const r = await verifyAuthentication(g.stores, g.cfg, g.hash, g.session, body.response as never);
    if (!r.ok) return jsonError(400, "verification-failed");
    log("INFO", "login.unlock.ok");
    return withSessionCookie(NextResponse.json({ ok: true }), g.cfg, r.cookieId);
  } catch (err) {
    log("WARNING", "passkey.unlock.error", errorFields(err));
    return jsonError(400, "verification-failed");
  }
}
