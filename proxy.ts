import { NextResponse, type NextRequest } from "next/server";
import { log } from "./lib/log";
import { directAccessMode, isInternalPath, lastHopPrefix, viaTrustedProxy } from "./lib/security/client-ip";
import { API_CSP, baseSecurityHeaders, newNonce, pageCsp } from "./lib/security/headers";

const SESSION_COOKIE = "__session";
/** Strony dostępne bez sesji. Pozostałe przekierowują na /login, jeśli nie ma ciasteczka. */
const PUBLIC_PAGES = new Set(["/login", "/prywatnosc", "/regulamin", "/rejestracja", "/rejestracja/potwierdz", "/robots.txt", "/manifest.webmanifest", "/sw.js"]);

/**
 * Proxy (dawniej middleware) działa przed każdą trasą:
 * - nonce i CSP dla stron HTML, nagłówki bezpieczeństwa dla wszystkiego,
 * - wstępne przekierowanie na /login bez ciasteczka. To tylko wygoda:
 *   prawdziwe sprawdzenie sesji robią strony i endpointy.
 */
export function proxy(req: NextRequest) {
  const isDev = process.env.NODE_ENV === "development";
  const path = req.nextUrl.pathname;
  const isApi = path.startsWith("/api/");

  // Etap 1 (N2): aplikacja tylko przez własną domenę, nie wprost przez adres run.app.
  // Wyjątek: Cloud Scheduler i Cloud Tasks (token OIDC sprawdza sam endpoint).
  const mode = directAccessMode();
  if (mode !== "allow" && !isInternalPath(path) && !viaTrustedProxy(req.headers)) {
    log("WARNING", "direct.request", { path: path.split("/").slice(0, isApi ? 3 : 2).join("/"), hop: lastHopPrefix(req.headers), xfh: req.headers.has("x-forwarded-host") });
    if (mode === "block") return applyHeaders(new NextResponse("Not found", { status: 404 }), isDev, API_CSP);
  }

  // Strona odpowiedzi na prośbę o termin: osoba zaproszona nie ma konta.
  const isPublicPage = PUBLIC_PAGES.has(path) || path.startsWith("/spotkanie/");
  if (!isApi && !isPublicPage && !req.cookies.get(SESSION_COOKIE)) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return applyHeaders(NextResponse.redirect(url, 307), isDev, API_CSP);
  }

  if (isApi) {
    // Te ścieżki zwracają strony HTML (simplePage) z własnym CSP z nonce.
    const csp = PAGE_CSP_PATHS.has(path) ? null : API_CSP;
    const res = NextResponse.next();
    res.headers.set("Cache-Control", "private, no-store");
    return applyHeaders(res, isDev, csp);
  }

  const nonce = newNonce();
  const csp = pageCsp(nonce, isDev);
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("Cache-Control", "private, no-store");
  return applyHeaders(res, isDev, csp);
}

function applyHeaders(res: NextResponse, isDev: boolean, csp: string | null) {
  for (const [k, v] of Object.entries(baseSecurityHeaders(isDev))) res.headers.set(k, v);
  if (csp) res.headers.set("Content-Security-Policy", csp);
  return res;
}

/** Ścieżki API, które same ustawiają CSP (strony HTML z lib/http.ts simplePage). */
const PAGE_CSP_PATHS = new Set(["/api/auth/callback", "/api/auth/finish", "/api/accounts/microsoft/callback", "/api/accounts/microsoft/finish"]);

export const config = {
  matcher: ["/((?!_next/static|_next/image|icons/|favicon.ico).*)"],
};
