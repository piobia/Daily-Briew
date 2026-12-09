import { NextResponse } from "next/server";
import type { AppConfig } from "./config";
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

/** Mała strona HTML zwracana bezpośrednio z route handlera (np. 403). */
export function simplePage(status: number, title: string, body: string, extraHead = "") {
  const html = `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${htmlEscape(title)}</title>${extraHead}</head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;line-height:1.5"><h1 style="font-size:1.4rem">${htmlEscape(title)}</h1>${body}</body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" },
  });
}
