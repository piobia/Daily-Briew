import { createHash, randomBytes } from "node:crypto";
import type { AppConfig } from "./config";
import type { SessionRecord, SessionStore, Stage } from "./store/types";

export const SESSION_COOKIE = "__session"; // jedyne ciasteczko, które przepuszcza Firebase Hosting

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function hashSessionId(id: string): string {
  return createHash("sha256").update(id).digest("hex");
}

export function cookieHeader(id: string, maxAgeMs: number, secure = true): string {
  const parts = [`${SESSION_COOKIE}=${id}`, "Path=/", "HttpOnly", "SameSite=Strict", `Max-Age=${Math.floor(maxAgeMs / 1000)}`];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearCookieHeader(secure = true): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`;
}

/** Tworzy nową sesję. Identyfikator trafia do ciasteczka, w bazie leży tylko jego skrót. */
export async function createSession(
  store: SessionStore,
  cfg: AppConfig,
  init: { stage: Stage; email?: string | null; uid?: string | null; oauth?: SessionRecord["oauth"] },
  now = new Date(),
): Promise<{ id: string; hash: string; record: SessionRecord }> {
  const id = randomToken();
  const hash = hashSessionId(id);
  const life = init.stage === "full" ? cfg.sessionAbsoluteMs : cfg.preAuthMs;
  const record: SessionRecord = {
    stage: init.stage,
    email: init.email ?? null,
    uid: init.uid ?? null,
    csrfToken: randomToken(24),
    oauth: init.oauth ?? null,
    webauthn: null,
    createdAt: now,
    lastSeenAt: now,
    expireAt: new Date(now.getTime() + life),
  };
  await store.create(hash, record);
  return { id, hash, record };
}

/** Wczytuje sesję i sprawdza oba limity czasu. Wygasła sesja jest usuwana. */
export async function loadSession(
  store: SessionStore,
  cfg: AppConfig,
  cookieValue: string | undefined | null,
  now = new Date(),
): Promise<{ hash: string; record: SessionRecord } | null> {
  if (!cookieValue || cookieValue.length < 20 || cookieValue.length > 100) return null;
  const hash = hashSessionId(cookieValue);
  const record = await store.get(hash);
  if (!record) return null;
  const t = now.getTime();
  const expired =
    t >= record.expireAt.getTime() ||
    (record.stage === "full" && t - record.lastSeenAt.getTime() >= cfg.sessionIdleMs);
  if (expired) {
    await store.delete(hash);
    return null;
  }
  return { hash, record };
}

/**
 * Podnosi sesję na wyższy etap pod NOWYM identyfikatorem (ochrona przed
 * session fixation). Stary dokument jest usuwany.
 */
export async function rotateSession(
  store: SessionStore,
  cfg: AppConfig,
  oldHash: string,
  next: { stage: Stage; email: string | null; uid?: string | null },
  now = new Date(),
): Promise<{ id: string; hash: string; record: SessionRecord }> {
  await store.delete(oldHash);
  return createSession(store, cfg, next, now);
}

/** Odświeża `lastSeenAt` najwyżej raz na minutę, żeby nie pisać do bazy przy każdym żądaniu. */
export async function touchSession(store: SessionStore, hash: string, record: SessionRecord, now = new Date()) {
  if (now.getTime() - record.lastSeenAt.getTime() > 60_000) {
    await store.update(hash, { lastSeenAt: now });
  }
}
