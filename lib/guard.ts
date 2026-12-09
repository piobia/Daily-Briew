import { NextResponse, type NextRequest } from "next/server";
import { getConfig, type AppConfig } from "./config";
import { isSafeMethod, isSameOriginRequest, safeEqual } from "./security/origin";
import { hitLimit, ipKey, tooMany, type Bucket } from "./security/ratelimit";
import { loadSession, SESSION_COOKIE, touchSession } from "./session";
import { getStores } from "./store";
import type { SessionRecord, Stage, Stores } from "./store/types";

export type GuardOk = { ok: true; hash: string; session: SessionRecord; cfg: AppConfig; stores: Stores };
export type GuardFail = { ok: false; response: NextResponse };

export function jsonError(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers: { "Cache-Control": "private, no-store" } });
}

/**
 * Wspólna bramka dla endpointów API:
 * - sesja musi istnieć i być na jednym z dozwolonych etapów,
 * - żądania zmieniające stan muszą przejść kontrolę Origin i tokenu CSRF.
 */
export async function requireSession(
  req: NextRequest,
  opts: { stages: Stage[]; csrf?: boolean; limit?: Bucket },
): Promise<GuardOk | GuardFail> {
  const cfg = getConfig();
  const stores = getStores();
  const loaded = await loadSession(stores.sessions, cfg, req.cookies.get(SESSION_COOKIE)?.value);
  if (!loaded) {
    // Zgadywanie ciasteczek: limit po adresie IP.
    const l = await hitLimit(stores, "auth", ipKey(req));
    return { ok: false, response: l.ok ? jsonError(401, "unauthorized") : tooMany(l.retryAfterSec, jsonError) };
  }
  if (!opts.stages.includes(loaded.record.stage)) return { ok: false, response: jsonError(403, "forbidden") };

  if (!isSafeMethod(req.method) && opts.csrf !== false) {
    if (!isSameOriginRequest(req.headers, cfg.appOrigin)) return { ok: false, response: jsonError(403, "bad-origin") };
    if (!safeEqual(req.headers.get("x-csrf-token"), loaded.record.csrfToken)) {
      return { ok: false, response: jsonError(403, "bad-csrf") };
    }
  }
  for (const bucket of new Set<Bucket>(["api", opts.limit ?? "api"])) {
    const l = await hitLimit(stores, bucket, loaded.hash.slice(0, 32));
    if (!l.ok) return { ok: false, response: tooMany(l.retryAfterSec, jsonError) };
  }
  await touchSession(stores.sessions, loaded.hash, loaded.record);
  return { ok: true, hash: loaded.hash, session: loaded.record, cfg, stores };
}

/** Limit po adresie IP dla tras bez sesji (logowanie). Zwraca odpowiedź 429 albo null. */
export async function ipLimited(req: NextRequest): Promise<NextResponse | null> {
  const l = await hitLimit(getStores(), "auth", ipKey(req));
  return l.ok ? null : tooMany(l.retryAfterSec, jsonError);
}
