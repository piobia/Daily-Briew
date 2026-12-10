import { NextResponse, type NextRequest } from "next/server";
import { API_CSP, baseSecurityHeaders, newNonce, pageCsp } from "./lib/security/headers";

const SESSION_COOKIE = "__session";
/** Strony dostępne bez sesji. Pozostałe przekierowują na /login, jeśli nie ma ciasteczka. */
const PUBLIC_PAGES = new Set(["/login", "/prywatnosc", "/robots.txt", "/manifest.webmanifest", "/sw.js"]);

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

  // Strona odpowiedzi na prośbę o termin: osoba zaproszona nie ma konta.
  const isPublicPage = PUBLIC_PAGES.has(path) || path.startsWith("/spotkanie/");
  if (!isApi && !isPublicPage && !req.cookies.get(SESSION_COOKIE)) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return applyHeaders(NextResponse.redirect(url, 307), isDev, API_CSP);
  }

  if (isApi) {
    // /api/auth/callback ustawia własne CSP z nonce dla formularza.
    const csp = path === "/api/auth/callback" ? null : API_CSP;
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

export const config = {
  matcher: ["/((?!_next/static|_next/image|icons/|favicon.ico).*)"],
};
