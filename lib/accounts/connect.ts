import { createHash } from "node:crypto";
import type { AppConfig } from "../config";
import { encryptToken } from "../crypto/envelope";
import type { Kms } from "../crypto/kms";
import { buildAuthUrl, type GoogleOAuth } from "../auth/google";
import { redirectUri } from "../auth/login-flow";
import { googleCalendar } from "../providers/google";
import type { Fetcher } from "../google/http";
import { randomToken } from "../session";
import type { AccountRecord, SessionRecord, SessionStore, Stores } from "../store/types";

export const SCOPE = {
  gmailRead: "https://www.googleapis.com/auth/gmail.readonly",
  gmailCompose: "https://www.googleapis.com/auth/gmail.compose",
  gmailModify: "https://www.googleapis.com/auth/gmail.modify",
  calendarEvents: "https://www.googleapis.com/auth/calendar.events",
  calendarList: "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  /** Wyłącznie zaproszenie na spotkanie i potwierdzenie terminu, po Twoim potwierdzeniu (zakładka „Spotkanie”). */
  gmailSend: "https://www.googleapis.com/auth/gmail.send",
} as const;

/**
 * Scope'y konta danych (autoryzacja przyrostowa, etap 1). Przy podłączeniu tylko odczyt Gmaila i kalendarz.
 * Uprawnienia, które pozwalają zmieniać pocztę, aplikacja prosi osobno, przy pierwszym użyciu funkcji:
 * gmail.compose wyłącznie do wersji roboczych, gmail.modify wyłącznie do przenoszenia do kosza,
 * gmail.send wyłącznie do zaproszeń na spotkanie i potwierdzeń terminu (lib/meeting/send-mail.ts),
 * zawsze po potwierdzeniu na ekranie.
 */
export const DATA_SCOPES = ["openid", "email", SCOPE.gmailRead, SCOPE.calendarEvents, SCOPE.calendarList];
const REQUIRED = [SCOPE.gmailRead, SCOPE.calendarEvents, SCOPE.calendarList];

export const OPTIONAL_SCOPES = { compose: SCOPE.gmailCompose, modify: SCOPE.gmailModify, send: SCOPE.gmailSend } as const;
export type OptionalFeature = keyof typeof OPTIONAL_SCOPES;
export const OPTIONAL_FEATURES = Object.keys(OPTIONAL_SCOPES) as OptionalFeature[];

/** Dodatkowe uprawnienia, których konto jeszcze nie ma. */
export function optionalMissing(granted: string[]): OptionalFeature[] {
  return OPTIONAL_FEATURES.filter((f) => !granted.includes(OPTIONAL_SCOPES[f]));
}

/** Scope'y do prośby: podstawowe + dodatkowe, które konto już ma (ponowne podłączenie ich nie traci) + nowo włączane. */
export function scopesFor(alreadyGranted: string[], features: OptionalFeature[] = []): string[] {
  const extra = OPTIONAL_FEATURES.filter((f) => features.includes(f) || alreadyGranted.includes(OPTIONAL_SCOPES[f])).map((f) => OPTIONAL_SCOPES[f]);
  return [...DATA_SCOPES, ...extra];
}

const COLORS = ["#4f46e5", "#059669", "#d97706", "#db2777", "#0891b2", "#65a30d"];

export function accountIdFor(googleSub: string): string {
  return createHash("sha256").update(`google-account:${googleSub}`).digest("hex").slice(0, 32);
}

export function missingScopes(granted: string[]): string[] {
  return REQUIRED.filter((s) => !granted.includes(s));
}

/** Krok 1: zapisuje w sesji `state`, `nonce` i PKCE, zwraca adres zgody Google. */
export async function startConnect(store: SessionStore, cfg: AppConfig, hash: string, loginHint?: string, now = new Date(), scopes: string[] = DATA_SCOPES) {
  const oauth = { state: randomToken(), nonce: randomToken(), verifier: randomToken(48), purpose: "connect" as const, createdAt: now };
  await store.update(hash, { oauth });
  return buildAuthUrl({
    clientId: cfg.googleClientId,
    redirectUri: redirectUri(cfg),
    scopes,
    state: oauth.state,
    nonce: oauth.nonce,
    verifier: oauth.verifier,
    // consent: Google zawsze wyda refresh token; select_account: wybór konta przy kilku zalogowanych.
    prompt: "consent select_account",
    accessType: "offline",
    includeGrantedScopes: false,
    loginHint,
  });
}

export type ConnectResult =
  | { kind: "ok"; accountId: string; missing: string[]; reconnected: boolean }
  | { kind: "invalid"; reason: string };

const CONNECT_MAX_AGE_MS = 10 * 60_000;

/**
 * Krok 2: sprawdza `state` i `nonce`, wymienia kod na refresh token, szyfruje go
 * i zapisuje konto. Ponowne podłączenie tego samego konta Google zachowuje jego ustawienia.
 */
export async function finishConnect(
  deps: { stores: Stores; cfg: AppConfig; google: GoogleOAuth; kms: Kms; fetcher?: Fetcher },
  input: { hash: string; session: SessionRecord; code: string | null; state: string | null },
  now = new Date(),
): Promise<ConnectResult> {
  const { stores, cfg, google, kms } = deps;
  const { session, hash } = input;
  const oauth = session.oauth;
  if (session.stage !== "full" || !oauth || oauth.purpose !== "connect") return { kind: "invalid", reason: "stage" };
  // Jednorazowość: dane OAuth znikają z sesji niezależnie od wyniku.
  await stores.sessions.update(hash, { oauth: null });
  if (now.getTime() - new Date(oauth.createdAt).getTime() > CONNECT_MAX_AGE_MS) return { kind: "invalid", reason: "expired" };
  if (!input.state || input.state !== oauth.state) return { kind: "invalid", reason: "state" };
  if (!input.code) return { kind: "invalid", reason: "code" };

  const tokens = await google.exchangeCode(input.code, oauth.verifier, redirectUri(cfg));
  const claims = await google.verifyIdToken(tokens.idToken);
  if (claims.nonce !== oauth.nonce) return { kind: "invalid", reason: "nonce" };
  if (!claims.sub || !claims.email || claims.email_verified !== true) return { kind: "invalid", reason: "identity" };
  if (!tokens.refreshToken) return { kind: "invalid", reason: "no-refresh-token" };

  const id = accountIdFor(claims.sub);
  const granted = (tokens.scope ?? "").split(/\s+/).filter(Boolean);
  const token = await encryptToken(kms, tokens.refreshToken, id);
  const existing = await stores.accounts.get(id);

  let calendars = existing?.calendars ?? [];
  if (!existing && granted.includes(SCOPE.calendarList)) {
    try {
      const access = await google.refreshAccessToken(tokens.refreshToken);
      const list = await googleCalendar(deps.fetcher ?? fetch, access).listCalendars();
      // Na start: kalendarz główny i własne kalendarze. Resztę wybierzesz w ustawieniach.
      calendars = list.map((c) => ({ id: c.id, name: c.name, primary: c.primary, selected: c.primary || c.accessRole === "owner" }));
    } catch {
      calendars = [];
    }
  }

  const email = claims.email.toLowerCase();
  if (existing) {
    await stores.accounts.update(id, { email, token, tokenV0: null, grantedScopes: granted, status: "ok", calendars, updatedAt: now });
  } else {
    const count = (await stores.accounts.list()).length;
    const rec: AccountRecord = {
      id,
      email,
      googleSub: claims.sub,
      label: email.endsWith("@gmail.com") ? "Prywatne" : "Firma",
      color: COLORS[count % COLORS.length],
      token,
      grantedScopes: granted,
      calendars,
      gmailLabels: [],
      metadataOnly: false,
      status: "ok",
      lastBriefAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await stores.accounts.put(rec);
  }
  return { kind: "ok", accountId: id, missing: missingScopes(granted), reconnected: !!existing };
}
