import { NextResponse, type NextRequest } from "next/server";
import { ipLimited } from "@/lib/guard";
import { startLogin } from "@/lib/auth/login-flow";
import { getConfig } from "@/lib/config";
import { withSessionCookie } from "@/lib/http";
import { log } from "@/lib/log";
import { getHub } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const limited = await ipLimited(req);
  if (limited) return limited;
  const cfg = getConfig();
  const { cookieId, url } = await startLogin(getHub().global.sessions, cfg);
  log("INFO", "login.start");
  return withSessionCookie(NextResponse.redirect(url, 302), cfg, cookieId, cfg.preAuthMs);
}
