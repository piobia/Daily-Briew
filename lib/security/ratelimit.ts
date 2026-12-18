import { createHash } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { log } from "../log";
import { clientIp } from "./client-ip";
import type { Stores } from "../store/types";

/**
 * Limity żądań (etap 7). Liczymy w Firestore, więc limit działa na wszystkich
 * instancjach Cloud Run. Klucz to skrót sesji albo skrót adresu IP: bez danych osobowych.
 */
export const LIMITS = {
  /** Logowanie i passkey (bez sesji): po adresie IP. */
  auth: { max: 30, windowSec: 600 },
  /** Każdy endpoint z sesją. */
  api: { max: 600, windowSec: 600 },
  /** Wywołania kosztowne (Claude, Speechify, Speech-to-Text). Przegląd maili zużywa kilka na mail. */
  ai: { max: 600, windowSec: 3600 },
  /** Strony publiczne (link do spotkania): po adresie IP i osobno po tokenie linku. */
  public: { max: 60, windowSec: 600 },
  /** Wysyłanie wniosku o konto: po adresie IP (do tego Turnstile). */
  register: { max: 5, windowSec: 3600 },
  /** Generowanie briefu i nagrania. */
  generate: { max: 20, windowSec: 3600 },
} as const;
export type Bucket = keyof typeof LIMITS;

/** Adres klienta (zob. client-ip.ts: nie da się go podrobić nagłówkiem), zapisywany wyłącznie jako skrót. */
export function ipKey(req: NextRequest): string {
  const ip = clientIp(req.headers);
  return createHash("sha256").update(`ip:${ip}`).digest("hex").slice(0, 32);
}

export type LimitResult = { ok: true } | { ok: false; retryAfterSec: number };

/**
 * failClosed: przy awarii licznika odmawiamy (strony publiczne bez logowania, etap 1).
 * Domyślnie awaria licznika nie blokuje aplikacji zalogowanemu użytkownikowi.
 */
export async function hitLimit(
  stores: Pick<Stores, "limits">,
  bucket: Bucket,
  subject: string,
  now = new Date(),
  opts: { failClosed?: boolean } = {},
): Promise<LimitResult> {
  const { max, windowSec } = LIMITS[bucket];
  const windowMs = windowSec * 1000;
  let count: number;
  try {
    count = await stores.limits.hit(`${bucket}:${subject}`, windowMs, now);
  } catch {
    if (opts.failClosed) {
      log("WARNING", "rate.counter-down", { reason: bucket });
      return { ok: false, retryAfterSec: 60 };
    }
    // Awaria licznika nie może zablokować aplikacji zalogowanemu użytkownikowi.
    return { ok: true };
  }
  if (count <= max) return { ok: true };
  if (count === max + 1) log("WARNING", "rate.limited", { reason: bucket });
  return { ok: false, retryAfterSec: Math.ceil((windowMs - (now.getTime() % windowMs)) / 1000) };
}

export function tooMany(retryAfterSec: number, make: (status: number, error: string) => NextResponse): NextResponse {
  const res = make(429, "rate-limited");
  res.headers.set("Retry-After", String(retryAfterSec));
  return res;
}
