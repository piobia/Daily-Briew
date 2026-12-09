/**
 * Ochrona CSRF, warstwa 2: żądanie zmieniające stan musi przyjść z naszej
 * domeny. `Origin` musi być równy APP_ORIGIN, a `Sec-Fetch-Site` (jeśli jest)
 * musi mówić `same-origin`.
 */
export function isSameOriginRequest(headers: Headers, appOrigin: string): boolean {
  const origin = headers.get("origin");
  if (origin !== appOrigin) return false;
  const site = headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  return true;
}

export function isSafeMethod(method: string): boolean {
  return method === "GET" || method === "HEAD" || method === "OPTIONS";
}

/** Porównanie w stałym czasie, żeby nie zdradzać tokenu przez czas odpowiedzi. */
export function safeEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}
