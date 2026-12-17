import type { AppConfig } from "../config";
import { createSession, randomToken, rotateSession } from "../session";
import type { SessionRecord, SessionStore } from "../store/types";
import { isAllowed } from "./allowlist";
import { buildAuthUrl, type GoogleOAuth } from "./google";

export const LOGIN_SCOPES = ["openid", "email"];

export function redirectUri(cfg: AppConfig) {
  return `${cfg.appOrigin}/api/auth/callback`;
}

/** Krok 1: nowa wstępna sesja z `state`, `nonce` i weryfikatorem PKCE, potem przekierowanie do Google. */
export async function startLogin(store: SessionStore, cfg: AppConfig, now = new Date()) {
  const oauth = { state: randomToken(), nonce: randomToken(), verifier: randomToken(48), purpose: "login" as const, createdAt: now };
  const s = await createSession(store, cfg, { stage: "pre", oauth }, now);
  const url = buildAuthUrl({
    clientId: cfg.googleClientId,
    redirectUri: redirectUri(cfg),
    scopes: LOGIN_SCOPES,
    state: oauth.state,
    nonce: oauth.nonce,
    verifier: oauth.verifier,
    prompt: "select_account",
  });
  return { cookieId: s.id, url };
}

export type FinishResult =
  | { kind: "ok"; cookieId: string; full: boolean }
  | { kind: "forbidden" }
  | { kind: "invalid"; reason: string };

/**
 * Krok 2: sprawdzenie `state`, wymiana kodu, weryfikacja ID tokenu i allowlista.
 * Adres spoza allowlisty kończy się 403 i usunięciem wstępnej sesji.
 */
export async function finishLogin(
  deps: {
    store: SessionStore;
    cfg: AppConfig;
    google: GoogleOAuth;
    /** Do kogo należy potwierdzony adres i czy ten użytkownik wymaga passkeya. null = brak dostępu. */
    userFor?: (email: string) => Promise<{ uid: string; requirePasskey: boolean } | null>;
  },
  input: { hash: string; session: SessionRecord; code: string | null; state: string | null },
  now = new Date(),
): Promise<FinishResult> {
  const { store, cfg, google } = deps;
  const { session, hash } = input;
  if (session.stage !== "pre" || !session.oauth || session.oauth.purpose !== "login") {
    return { kind: "invalid", reason: "stage" };
  }
  if (!input.state || input.state !== session.oauth.state) {
    await store.delete(hash);
    return { kind: "invalid", reason: "state" };
  }
  if (!input.code) {
    await store.delete(hash);
    return { kind: "invalid", reason: "code" };
  }
  const tokens = await google.exchangeCode(input.code, session.oauth.verifier, redirectUri(cfg));
  const claims = await google.verifyIdToken(tokens.idToken);
  if (claims.nonce !== session.oauth.nonce) {
    await store.delete(hash);
    return { kind: "invalid", reason: "nonce" };
  }
  // Wersja testowa: osoby testowe dodane przez właściciela nie są na liście dozwolonych, więc o dostępie
  // decyduje wtedy userFor (adres musi należeć do istniejącego użytkownika). Produkcja: tylko lista.
  const listed = isAllowed(claims.email, cfg.allowedEmails) || (cfg.appEnv === "test" && !!deps.userFor);
  if (claims.email_verified !== true || !listed) {
    await store.delete(hash);
    return { kind: "forbidden" };
  }
  const email = claims.email!.toLowerCase();
  const user = deps.userFor ? await deps.userFor(email) : { uid: null, requirePasskey: true };
  if (!user) {
    await store.delete(hash);
    return { kind: "forbidden" };
  }
  // Bez wymogu passkeya samo Google (allowlista + zweryfikowany adres) daje pełną sesję.
  const full = user.requirePasskey === false;
  const next = await rotateSession(store, cfg, hash, { stage: full ? "full" : "google", email, uid: user.uid }, now);
  return { kind: "ok", cookieId: next.id, full };
}
