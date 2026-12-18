import { createHash } from "node:crypto";
import type { AppConfig } from "../config";
import { encryptToken } from "../crypto/envelope";
import type { Kms } from "../crypto/kms";
import { buildMicrosoftAuthUrl, type MicrosoftOAuth } from "../auth/microsoft";
import type { Fetcher } from "../google/http";
import { graphGet } from "../microsoft/http";
import { microsoftCalendar } from "../providers/microsoft";
import { randomToken } from "../session";
import type { AccountRecord, SessionStore, Stores, SessionRecord } from "../store/types";
import type { OptionalFeature } from "./connect";

/**
 * Etap 4: podłączanie konta Microsoft (Outlook.com, Microsoft 365) jako konta danych.
 * Tak jak w Gmailu: na start odczyt poczty i kalendarz, resztę aplikacja prosi przy pierwszym użyciu.
 * Mail.ReadWrite wyłącznie do wersji roboczych i przenoszenia do „Elementów usuniętych”,
 * Mail.Send wyłącznie do próśb o spotkanie (lib/meeting/send-mail.ts), zawsze po potwierdzeniu.
 */
export const MS_SCOPE = {
  mailRead: "Mail.Read",
  mailReadWrite: "Mail.ReadWrite",
  mailSend: "Mail.Send",
  calendars: "Calendars.ReadWrite",
  user: "User.Read",
} as const;

export const MS_BASE_SCOPES = ["openid", "email", "offline_access", MS_SCOPE.user, MS_SCOPE.mailRead, MS_SCOPE.calendars];
const MS_REQUIRED = [MS_SCOPE.mailRead, MS_SCOPE.calendars];
export const MS_OPTIONAL: Record<OptionalFeature, string> = { compose: MS_SCOPE.mailReadWrite, modify: MS_SCOPE.mailReadWrite, send: MS_SCOPE.mailSend };

/** Microsoft zwraca zakresy czasem z prefiksem https://graph.microsoft.com/ i w różnej wielkości liter. */
export function normalizeMsScope(s: string): string {
  return s.replace(/^https:\/\/graph\.microsoft\.com\//i, "").toLowerCase();
}
const has = (granted: string[], scope: string) => granted.some((g) => normalizeMsScope(g) === scope.toLowerCase());

export function msMissingScopes(granted: string[]): string[] {
  return MS_REQUIRED.filter((s) => !has(granted, s));
}
export function msHasFeature(granted: string[], f: OptionalFeature): boolean {
  return has(granted, MS_OPTIONAL[f]);
}
/** Zakresy do prośby: podstawowe + już przyznane dodatkowe + nowo włączane. */
export function msScopesFor(alreadyGranted: string[], features: OptionalFeature[] = []): string[] {
  const extra = new Set<string>();
  for (const f of Object.keys(MS_OPTIONAL) as OptionalFeature[]) if (features.includes(f) || msHasFeature(alreadyGranted, f)) extra.add(MS_OPTIONAL[f]);
  return [...MS_BASE_SCOPES, ...extra];
}

export function msAccountIdFor(msId: string): string {
  return createHash("sha256").update(`microsoft-account:${msId}`).digest("hex").slice(0, 32);
}

export const msRedirectUri = (cfg: AppConfig) => `${cfg.appOrigin}/api/accounts/microsoft/callback`;

export async function startMicrosoftConnect(store: SessionStore, cfg: AppConfig, ms: MicrosoftOAuth, hash: string, scopes: string[], loginHint?: string, now = new Date()) {
  const oauth = { state: randomToken(), nonce: randomToken(), verifier: randomToken(48), purpose: "connect-microsoft" as const, createdAt: now };
  await store.update(hash, { oauth });
  return buildMicrosoftAuthUrl({ clientId: ms.clientId, redirectUri: msRedirectUri(cfg), scopes, state: oauth.state, verifier: oauth.verifier, loginHint });
}

const MAX_AGE_MS = 10 * 60_000;
const COLORS = ["#0078d4", "#059669", "#d97706", "#db2777", "#0891b2", "#65a30d"];

export type MsConnectResult = { kind: "ok"; accountId: string; missing: string[]; reconnected: boolean } | { kind: "invalid"; reason: string };

export async function finishMicrosoftConnect(
  deps: { stores: Stores; cfg: AppConfig; ms: MicrosoftOAuth; kms: Kms; fetcher?: Fetcher },
  input: { hash: string; session: SessionRecord; code: string | null; state: string | null; error?: string | null },
  now = new Date(),
): Promise<MsConnectResult> {
  const { stores, cfg, ms, kms } = deps;
  const fetcher = deps.fetcher ?? fetch;
  const oauth = input.session.oauth;
  if (input.session.stage !== "full" || !oauth || oauth.purpose !== "connect-microsoft") return { kind: "invalid", reason: "stage" };
  await stores.sessions.update(input.hash, { oauth: null });
  if (now.getTime() - new Date(oauth.createdAt).getTime() > MAX_AGE_MS) return { kind: "invalid", reason: "expired" };
  if (!input.state || input.state !== oauth.state) return { kind: "invalid", reason: "state" };
  if (input.error) return { kind: "invalid", reason: "denied" };
  if (!input.code) return { kind: "invalid", reason: "code" };

  const tokens = await ms.exchangeCode(input.code, oauth.verifier, msRedirectUri(cfg));
  if (!tokens.refreshToken) return { kind: "invalid", reason: "no-refresh-token" };
  const me = await graphGet<{ id?: string; mail?: string | null; userPrincipalName?: string }>(fetcher, tokens.accessToken, "/me?$select=id,mail,userPrincipalName", "me");
  const email = (me.mail || me.userPrincipalName || "").toLowerCase();
  if (!me.id || !email.includes("@")) return { kind: "invalid", reason: "identity" };

  const id = msAccountIdFor(me.id);
  const granted = tokens.scope.split(/\s+/).filter(Boolean);
  const token = await encryptToken(kms, tokens.refreshToken, id);
  const existing = await stores.accounts.get(id);

  let calendars = existing?.calendars ?? [];
  if (!existing) {
    try {
      const list = await microsoftCalendar(fetcher, tokens.accessToken, email).listCalendars();
      calendars = list.map((c) => ({ id: c.id, name: c.name, primary: c.primary, selected: c.primary }));
    } catch {
      calendars = [];
    }
  }
  if (existing) {
    await stores.accounts.update(id, { email, token, tokenV0: null, grantedScopes: granted, status: "ok", calendars, updatedAt: now });
  } else {
    const count = (await stores.accounts.list()).length;
    const rec: AccountRecord = {
      id,
      provider: "microsoft",
      email,
      googleSub: `microsoft:${me.id}`,
      label: "Outlook",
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
  return { kind: "ok", accountId: id, missing: msMissingScopes(granted), reconnected: !!existing };
}
