/** Nagłówki bezpieczeństwa wspólne dla wszystkich odpowiedzi. */
export function baseSecurityHeaders(isDev: boolean): Record<string, string> {
  const h: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    // "same-origin", nie "no-referrer": przy no-referrer przeglądarka wysyła w POST nagłówek
    // `Origin: null`, a sprawdzenie Origin (CSRF) odrzuca wtedy każde żądanie. Na zewnątrz nic nie wycieka.
    "Referrer-Policy": "same-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "microphone=(self), camera=(), geolocation=(), payment=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
  };
  if (!isDev) h["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains";
  return h;
}

/** CSP dla stron HTML, z nonce generowanym na każde żądanie. */
export function pageCsp(nonce: string, isDev: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'nonce-${nonce}'${isDev ? " 'unsafe-inline'" : ""}`,
    // Zdjęcia do karty tematu (brief o temacie) tylko z Wikipedii.
    "img-src 'self' blob: data: https://upload.wikimedia.org",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    // Cloudflare Turnstile (formularz rejestracji) działa w ramce z challenges.cloudflare.com.
    "frame-src https://challenges.cloudflare.com",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self' https://accounts.google.com",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

/** CSP dla odpowiedzi API (JSON): niczego nie wolno ładować. */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";

export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("base64");
}
