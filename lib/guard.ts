import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getConfig, type AppConfig } from "./config";
import { isSafeMethod, isSameOriginRequest, safeEqual } from "./security/origin";
import { hitLimit, ipKey, tooMany, type Bucket } from "./security/ratelimit";
import { loadSession, SESSION_COOKIE, touchSession } from "./session";
import { getHub } from "./store";
import { NoUserSpaceError } from "./store/hub";
import type { DataHub, SessionRecord, Stage, Stores } from "./store/types";
import { isActive } from "./registration";
import { OWNER_ID, resolveUid } from "./users";

/**
 * uid: użytkownik z sesji (pusty tylko na etapie „pre”, czyli przed potwierdzeniem tożsamości).
 * stores: magazyny wyłącznie tego użytkownika.
 */
export type GuardOk = { ok: true; hash: string; session: SessionRecord; cfg: AppConfig; stores: Stores; uid: string | null };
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
  const hub = getHub();
  const global = hub.global;
  const loaded = await loadSession(global.sessions, cfg, req.cookies.get(SESSION_COOKIE)?.value);
  if (!loaded) {
    // Zgadywanie ciasteczek: limit po adresie IP.
    const l = await hitLimit(global, "auth", ipKey(req));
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
    const l = await hitLimit(global, bucket, loaded.hash.slice(0, 32));
    if (!l.ok) return { ok: false, response: tooMany(l.retryAfterSec, jsonError) };
  }
  const scoped = await storesForSession(hub, cfg, loaded.hash, loaded.record);
  if (!scoped) return { ok: false, response: jsonError(403, "forbidden") };
  await touchSession(global.sessions, loaded.hash, loaded.record);
  return { ok: true, hash: loaded.hash, session: loaded.record, cfg, stores: scoped.stores, uid: scoped.uid };
}

/**
 * Magazyny dla sesji. Na etapie „pre” (przed passkeyem, użytkownik nieznany) tylko sesje, limity
 * i wspólna lista passkeyów: każda inna próba sięgnięcia po dane kończy się wyjątkiem.
 * Na pozostałych etapach uid z sesji; sesja sprzed zmiany dostaje go raz i zapisuje (bez ponownego logowania).
 */
export async function storesForSession(
  hub: DataHub,
  cfg: AppConfig,
  hash: string,
  session: SessionRecord,
): Promise<{ uid: string | null; stores: Stores } | null> {
  if (session.stage === "pre") return { uid: null, stores: preStores(hub) };
  const uid = await resolveUid(hub.global, cfg, session);
  if (!uid) return null;
  // Konto zablokowane, usunięte albo jeszcze niepotwierdzone: odmowa przy każdym żądaniu, nie tylko przy logowaniu.
  if (uid !== OWNER_ID) {
    const user = await hub.global.users.get(uid);
    if (!isActive(user)) return null;
    const last = user!.lastActiveAt?.getTime() ?? 0;
    if (Date.now() - last > 3600_000) await hub.global.users.update(uid, { lastActiveAt: new Date() });
  }
  if (session.uid !== uid) {
    await hub.global.sessions.update(hash, { uid });
    session.uid = uid;
  }
  try {
    return { uid, stores: await hub.forUser(uid) };
  } catch (e) {
    if (e instanceof NoUserSpaceError) return null;
    throw e;
  }
}

function preStores(hub: DataHub): Stores {
  const allowed: Partial<Stores> = { sessions: hub.global.sessions, limits: hub.global.limits, passkeys: hub.global.passkeys };
  return new Proxy(allowed as Stores, {
    get(target, prop) {
      if (typeof prop === "string" && prop !== "then" && !(prop in target)) throw new Error(`pre-session: brak dostępu do ${prop}`);
      return Reflect.get(target, prop);
    },
  });
}

/** Limit po adresie IP dla tras bez sesji (logowanie). Zwraca odpowiedź 429 albo null. */
export async function ipLimited(req: NextRequest): Promise<NextResponse | null> {
  const l = await hitLimit(getHub().global, "auth", ipKey(req));
  return l.ok ? null : tooMany(l.retryAfterSec, jsonError);
}

/**
 * Strony publiczne (link do spotkania): limit po adresie IP i po tokenie linku (zgadywanie tokenów
 * z wielu adresów i wiele żądań do jednego linku). Przy awarii licznika odmowa.
 */
export async function publicLimited(req: NextRequest, token: string): Promise<NextResponse | null> {
  const global = getHub().global;
  const tokenKey = createHash("sha256").update(`link:${token}`).digest("hex").slice(0, 32);
  for (const subject of [ipKey(req), tokenKey]) {
    const l = await hitLimit(global, "public", subject, new Date(), { failClosed: true });
    if (!l.ok) return tooMany(l.retryAfterSec, jsonError);
  }
  return null;
}
