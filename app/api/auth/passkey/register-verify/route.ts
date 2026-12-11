import { NextResponse, type NextRequest } from "next/server";
import { canRegister, verifyRegistration } from "@/lib/auth/passkey";
import { jsonError, requireSession } from "@/lib/guard";
import { withSessionCookie } from "@/lib/http";
import { errorFields, log } from "@/lib/log";

export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["google", "full"], limit: "auth" });
  if (!g.ok) return g.response;
  if (!(await canRegister(g.stores, g.cfg, g.session))) return jsonError(403, "passkey-exists");
  const body = (await req.json().catch(() => null)) as { response?: unknown; deviceLabel?: string } | null;
  if (!body?.response) return jsonError(400, "bad-request");
  try {
    const r = await verifyRegistration(g.stores, g.cfg, g.hash, g.session, body.response as never, String(body.deviceLabel ?? "Urządzenie"));
    if (!r.ok) return jsonError(400, "verification-failed");
    log("INFO", "passkey.registered");
    const res = NextResponse.json({ ok: true });
    return r.cookieId ? withSessionCookie(res, g.cfg, r.cookieId) : res;
  } catch (err) {
    log("WARNING", "passkey.register.error", errorFields(err));
    return jsonError(400, "verification-failed");
  }
}
