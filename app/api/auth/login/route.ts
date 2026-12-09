import { NextResponse } from "next/server";
import { startLogin } from "@/lib/auth/login-flow";
import { getConfig } from "@/lib/config";
import { withSessionCookie } from "@/lib/http";
import { log } from "@/lib/log";
import { getStores } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const cfg = getConfig();
  const { cookieId, url } = await startLogin(getStores().sessions, cfg);
  log("INFO", "login.start");
  return withSessionCookie(NextResponse.redirect(url, 302), cfg, cookieId, cfg.preAuthMs);
}
