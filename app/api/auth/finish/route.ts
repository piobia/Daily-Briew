import { NextResponse, type NextRequest } from "next/server";
import { ipLimited, storesForSession } from "@/lib/guard";
import { finishConnect } from "@/lib/accounts/connect";
import { googleOAuth } from "@/lib/auth/google";
import { kmsForUser } from "@/lib/crypto";
import { finishLogin, type DenyReason, type UserForResult } from "@/lib/auth/login-flow";
import { decideLogin } from "@/lib/registration";
import { getConfig } from "@/lib/config";
import { simplePage, withClearedCookie, withSessionCookie } from "@/lib/http";
import { errorFields, log } from "@/lib/log";
import { isSameOriginRequest } from "@/lib/security/origin";
import { loadSession, SESSION_COOKIE } from "@/lib/session";
import { getHub } from "@/lib/store";
import { resolveUid } from "@/lib/users";

export const dynamic = "force-dynamic";

const FORBIDDEN: Record<DenyReason, string> = {
  none: `<p>To konto Google nie ma jeszcze konta w Daily Brief.</p><p><a href="/rejestracja">Załóż konto</a> · <a href="/login">Zaloguj się innym kontem</a></p>`,
  blocked: `<p>To konto zostało zablokowane. Jeśli to pomyłka, napisz do administratora aplikacji.</p><p><a href="/login">Zaloguj się innym kontem</a></p>`,
  invited: `<p>Twoje konto czeka na potwierdzenie. Otwórz link z maila o akceptacji wniosku i zaloguj się tym samym kontem Google, na które składałeś wniosek. Link jest ważny 7 dni.</p><p><a href="/login">Zaloguj się innym kontem</a></p>`,
};

export async function POST(req: NextRequest) {
  const limited = await ipLimited(req);
  if (limited) return limited;
  const cfg = getConfig();
  const hub = getHub();
  // Tu nie ma jeszcze tokenu CSRF (callback go nie zna). Ochroną jest Origin + `state` z sesji.
  if (!isSameOriginRequest(req.headers, cfg.appOrigin)) {
    log("WARNING", "login.finish.bad-origin");
    return simplePage(403, "Brak dostępu", "<p>Nieprawidłowe żądanie.</p>");
  }
  const loaded = await loadSession(hub.global.sessions, cfg, req.cookies.get(SESSION_COOKIE)?.value);
  if (!loaded) {
    return NextResponse.redirect(`${cfg.appOrigin}/login?blad=sesja`, 303);
  }
  const form = await req.formData();
  const code = form.get("code")?.toString() ?? null;
  const state = form.get("state")?.toString() ?? null;

  // Powrót z podłączania konta danych (sesja pełna, cel „connect”).
  if (loaded.record.oauth?.purpose === "connect") {
    try {
      const scoped = await storesForSession(hub, cfg, loaded.hash, loaded.record);
      if (!scoped) return NextResponse.redirect(`${cfg.appOrigin}/konta?wynik=blad`, 303);
      const stores = scoped.stores;
      const r = await finishConnect(
        { stores, cfg, google: googleOAuth(cfg.googleClientId, cfg.googleClientSecret), kms: kmsForUser(scoped.uid) },
        { hash: loaded.hash, session: loaded.record, code, state },
      );
      if (r.kind === "ok") {
        log("INFO", "account.connect.ok", { count: r.missing.length });
        const q = r.missing.length ? "brak-uprawnien" : "polaczono";
        return NextResponse.redirect(`${cfg.appOrigin}/konta?wynik=${q}`, 303);
      }
      log("WARNING", "account.connect.invalid", { reason: r.kind === "invalid" ? r.reason : undefined });
      return NextResponse.redirect(`${cfg.appOrigin}/konta?wynik=blad`, 303);
    } catch (err) {
      log("ERROR", "account.connect.error", errorFields(err));
      return NextResponse.redirect(`${cfg.appOrigin}/konta?wynik=blad`, 303);
    }
  }

  try {
    const userFor = async (email: string, verify: { uid: string; tokenHash: string } | null): Promise<UserForResult> => {
      const uid = await resolveUid(hub.global, cfg, { uid: null, email });
      if (!uid) return { denied: "none" };
      const decision = await decideLogin(hub.global, await hub.global.users.get(uid), email, verify);
      if (!decision.ok) return { denied: decision.reason };
      const { requirePasskey } = await (await hub.forUser(uid)).settings.get();
      return { uid, requirePasskey };
    };
    const result = await finishLogin(
      { store: hub.global.sessions, cfg, google: googleOAuth(cfg.googleClientId, cfg.googleClientSecret), userFor },
      { hash: loaded.hash, session: loaded.record, code, state },
    );
    if (result.kind === "ok") {
      log("INFO", "login.google.ok", { full: result.full });
      if (result.full) return withSessionCookie(NextResponse.redirect(`${cfg.appOrigin}/`, 303), cfg, result.cookieId);
      return withSessionCookie(NextResponse.redirect(`${cfg.appOrigin}/passkey`, 303), cfg, result.cookieId, cfg.preAuthMs);
    }
    if (result.kind === "forbidden") {
      log("WARNING", "login.forbidden", { reason: result.reason });
      return withClearedCookie(simplePage(403, "Brak dostępu", FORBIDDEN[result.reason ?? "none"]), cfg);
    }
    log("WARNING", "login.invalid", { reason: result.reason });
    return withClearedCookie(NextResponse.redirect(`${cfg.appOrigin}/login?blad=sesja`, 303), cfg);
  } catch (err) {
    log("ERROR", "login.finish.error", errorFields(err));
    return withClearedCookie(NextResponse.redirect(`${cfg.appOrigin}/login?blad=google`, 303), cfg);
  }
}
