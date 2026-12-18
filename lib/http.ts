import { NextResponse } from "next/server";
import type { AppConfig } from "./config";
import { newNonce } from "./security/headers";
import { clearCookieHeader, cookieHeader } from "./session";

export function secureCookies(cfg: AppConfig) {
  // Chrome akceptuje ciasteczka Secure także na http://localhost.
  return cfg.appOrigin.startsWith("https://") || cfg.appHost.startsWith("localhost");
}

export function withSessionCookie(res: NextResponse, cfg: AppConfig, id: string, maxAgeMs = cfg.sessionAbsoluteMs) {
  res.headers.append("Set-Cookie", cookieHeader(id, maxAgeMs, secureCookies(cfg)));
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

export function withClearedCookie(res: NextResponse, cfg: AppConfig) {
  res.headers.append("Set-Cookie", clearCookieHeader(secureCookies(cfg)));
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

export function htmlEscape(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Znak aplikacji (dymek z falą dźwięku), ten sam co w components/Logo.tsx. */
const LOGO_PATH =
  "M23 10h50a15 15 0 0 1 15 15v28a15 15 0 0 1-15 15H44L21 88V67.6A15 15 0 0 1 8 53V25a15 15 0 0 1 15-15Z" +
  "M28 28a3 3 0 0 0-3 3v14a3 3 0 0 0 6 0V31a3 3 0 0 0-3-3Z" +
  "M41 20a3 3 0 0 0-3 3v32a3 3 0 0 0 6 0V23a3 3 0 0 0-3-3Z" +
  "M54 25a3 3 0 0 0-3 3v22a3 3 0 0 0 6 0V28a3 3 0 0 0-3-3Z" +
  "M67 31a3 3 0 0 0-3 3v9a3 3 0 0 0 6 0v-9a3 3 0 0 0-3-3Z";

const PAGE_CSS = `
*{box-sizing:border-box}
html{color-scheme:light dark}
body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:2rem 1.5rem;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.5;background:#f8fafc;color:#0f172a}
.wrap{width:100%;max-width:22rem;text-align:center}
.mark{display:inline-grid;place-items:center;width:5rem;height:5rem;border-radius:1.75rem;background:linear-gradient(135deg,#6366f1,#312e81);color:#fff;box-shadow:0 20px 25px -5px rgba(49,46,129,.3)}
.mark svg{width:3rem;height:3rem}
.name{margin:1.25rem 0 0;font-size:1.875rem;font-weight:600;letter-spacing:-.025em}
.name span{color:#4f46e5}
.tag{margin:.25rem 0 0;font-size:.875rem;color:#64748b}
.card{margin-top:2.5rem;padding:1.5rem;border-radius:1.5rem;background:rgba(255,255,255,.9);border:1px solid rgba(226,232,240,.8);box-shadow:0 20px 25px -5px rgba(15,23,42,.05)}
h1{margin:0;font-size:1.125rem;font-weight:600}
.card p{margin:.5rem 0 0;font-size:.9rem;color:#475569}
.card a{color:#4f46e5}
.bar{position:relative;height:.375rem;margin-top:1.25rem;border-radius:999px;background:#e0e7ff;overflow:hidden}
.bar i{position:absolute;inset:0 auto 0 0;width:40%;border-radius:999px;background:linear-gradient(90deg,#6366f1,#4338ca);animation:slide 1.2s ease-in-out infinite}
@keyframes slide{0%{left:-40%}100%{left:100%}}
@media (prefers-reduced-motion:reduce){.bar i{animation:none;width:100%;opacity:.6}}
button{margin-top:1rem;padding:.75rem 1.25rem;border:0;border-radius:1rem;font:inherit;font-weight:500;color:#fff;background:linear-gradient(135deg,#6366f1,#4338ca)}
@media (prefers-color-scheme:dark){
body{background:#020617;color:#f1f5f9}
.name span,.card a{color:#818cf8}
.tag{color:#94a3b8}
.card{background:rgba(15,23,42,.8);border-color:#1e293b;box-shadow:0 20px 25px -5px rgba(0,0,0,.3)}
.card p{color:#94a3b8}
.bar{background:#1e1b4b}
}`;

/**
 * Mała strona HTML zwracana bezpośrednio z route handlera (np. 403, kończenie logowania),
 * w oprawie aplikacji: znak, napis DailyBrief, karta. `progress` dodaje pasek postępu.
 * Ustawia własne, ścisłe CSP (styl i skrypt tylko z nonce); proxy go nie nadpisuje
 * dla ścieżek z PAGE_CSP_PATHS w proxy.ts.
 */
export function simplePage(
  status: number,
  title: string,
  body: string,
  opts: { progress?: boolean; script?: string } = {},
) {
  const nonce = newNonce();
  const bar = opts.progress ? `<div class="bar" role="progressbar" aria-label="Postęp logowania"><i></i></div>` : "";
  const script = opts.script ? `<script nonce="${nonce}">${opts.script}</script>` : "";
  const html = `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#312e81"><title>${htmlEscape(title)} · DailyBrief</title><style nonce="${nonce}">${PAGE_CSS}</style></head><body><main class="wrap"><span class="mark"><svg viewBox="0 0 96 96" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${LOGO_PATH}"/></svg></span><p class="name">Daily<span>Brief</span></p><p class="tag">Twój prywatny brief dnia</p><section class="card"><h1>${htmlEscape(title)}</h1>${body}${bar}</section></main>${script}</body></html>`;
  return new NextResponse(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
    },
  });
}
