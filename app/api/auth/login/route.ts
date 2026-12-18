import { NextResponse, type NextRequest } from "next/server";
import { ipLimited } from "@/lib/guard";
import { startLogin } from "@/lib/auth/login-flow";
import { parseVerifyToken } from "@/lib/registration";
import { getConfig } from "@/lib/config";
import { withSessionCookie } from "@/lib/http";
import { log } from "@/lib/log";
import { getHub } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const limited = await ipLimited(req);
  if (limited) return limited;
  const cfg = getConfig();
  // Link weryfikacyjny z maila (zaakceptowany wniosek): logowanie potwierdzi adres i uruchomi konto.
  const verify = parseVerifyToken(req.nextUrl.searchParams.get("verify"));
  const { cookieId, url } = await startLogin(getHub().global.sessions, cfg, new Date(), verify);
  log("INFO", "login.start");
  return withSessionCookie(NextResponse.redirect(url, 302), cfg, cookieId, cfg.preAuthMs);
}
