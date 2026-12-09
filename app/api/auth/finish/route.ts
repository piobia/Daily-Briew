import { NextResponse, type NextRequest } from "next/server";
import { googleOAuth } from "@/lib/auth/google";
import { finishLogin } from "@/lib/auth/login-flow";
import { getConfig } from "@/lib/config";
import { simplePage, withClearedCookie, withSessionCookie } from "@/lib/http";
import { errorFields, log } from "@/lib/log";
import { isSameOriginRequest } from "@/lib/security/origin";
import { loadSession, SESSION_COOKIE } from "@/lib/session";
import { getStores } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const cfg = getConfig();
  const stores = getStores();
  // Tu nie ma jeszcze tokenu CSRF (callback go nie zna). Ochroną jest Origin + `state` z sesji.
  if (!isSameOriginRequest(req.headers, cfg.appOrigin)) {
    log("WARNING", "login.finish.bad-origin");
    return simplePage(403, "Brak dostępu", "<p>Nieprawidłowe żądanie.</p>");
  }
  const loaded = await loadSession(stores.sessions, cfg, req.cookies.get(SESSION_COOKIE)?.value);
  if (!loaded) {
    return NextResponse.redirect(`${cfg.appOrigin}/login?blad=sesja`, 303);
  }
  const form = await req.formData();
  try {
    const result = await finishLogin(
      { store: stores.sessions, cfg, google: googleOAuth(cfg.googleClientId, cfg.googleClientSecret) },
      { hash: loaded.hash, session: loaded.record, code: form.get("code")?.toString() ?? null, state: form.get("state")?.toString() ?? null },
    );
    if (result.kind === "ok") {
      log("INFO", "login.google.ok");
      return withSessionCookie(NextResponse.redirect(`${cfg.appOrigin}/passkey`, 303), cfg, result.cookieId, cfg.preAuthMs);
    }
    if (result.kind === "forbidden") {
      log("WARNING", "login.forbidden");
      return withClearedCookie(
        simplePage(403, "Brak dostępu", `<p>To konto Google nie ma dostępu do tej aplikacji.</p><p><a href="/login">Zaloguj się innym kontem</a></p>`),
        cfg,
      );
    }
    log("WARNING", "login.invalid", { reason: result.reason });
    return withClearedCookie(NextResponse.redirect(`${cfg.appOrigin}/login?blad=sesja`, 303), cfg);
  } catch (err) {
    log("ERROR", "login.finish.error", errorFields(err));
    return withClearedCookie(NextResponse.redirect(`${cfg.appOrigin}/login?blad=google`, 303), cfg);
  }
}
