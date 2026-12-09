import { createHash } from "node:crypto";
import { OAuth2Client } from "google-auth-library";

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";

/** Refresh token unieważniony (cofnięta zgoda, zmiana hasła, revoke): konto trzeba podłączyć ponownie. */
export class InvalidGrantError extends Error {
  constructor() {
    super("invalid-grant");
    this.name = "InvalidGrantError";
  }
}

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function buildAuthUrl(p: {
  clientId: string;
  redirectUri: string;
  scopes: string[];
  state: string;
  nonce: string;
  verifier: string;
  prompt?: string;
  accessType?: "online" | "offline";
  loginHint?: string;
  includeGrantedScopes?: boolean;
}): string {
  const u = new URL(GOOGLE_AUTH_URL);
  u.searchParams.set("client_id", p.clientId);
  u.searchParams.set("redirect_uri", p.redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", p.scopes.join(" "));
  u.searchParams.set("state", p.state);
  u.searchParams.set("nonce", p.nonce);
  u.searchParams.set("code_challenge", pkceChallenge(p.verifier));
  u.searchParams.set("code_challenge_method", "S256");
  u.searchParams.set("access_type", p.accessType ?? "online");
  if (p.prompt) u.searchParams.set("prompt", p.prompt);
  if (p.loginHint) u.searchParams.set("login_hint", p.loginHint);
  if (p.includeGrantedScopes !== undefined) u.searchParams.set("include_granted_scopes", String(p.includeGrantedScopes));
  return u.toString();
}

export type IdTokenClaims = { email?: string; email_verified?: boolean; nonce?: string; sub?: string };

/** Interfejs wstrzykiwany do przepływu logowania, żeby dało się go testować bez Google. */
export interface GoogleOAuth {
  exchangeCode(code: string, verifier: string, redirectUri: string): Promise<{ idToken: string; refreshToken?: string; scope?: string }>;
  verifyIdToken(idToken: string): Promise<IdTokenClaims>;
  /** Nowy access token z refresh tokenu. Rzuca InvalidGrantError, gdy token jest unieważniony. */
  refreshAccessToken(refreshToken: string): Promise<string>;
  /** Unieważnia token po stronie Google. */
  revoke(token: string): Promise<void>;
}

export function googleOAuth(clientId: string, clientSecret: string): GoogleOAuth {
  const client = new OAuth2Client({ clientId });
  return {
    async exchangeCode(code, verifier, redirectUri) {
      const res = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
          code_verifier: verifier,
        }),
      });
      if (!res.ok) {
        const err = new Error("token-exchange-failed") as Error & { code: number };
        err.code = res.status;
        throw err;
      }
      const body = (await res.json()) as { id_token?: string; refresh_token?: string; scope?: string };
      if (!body.id_token) throw new Error("no-id-token");
      return { idToken: body.id_token, refreshToken: body.refresh_token, scope: body.scope };
    },
    async verifyIdToken(idToken) {
      // Sprawdza podpis (klucze Google), `aud`, `iss` i `exp`.
      const ticket = await client.verifyIdToken({ idToken, audience: clientId });
      const p = ticket.getPayload();
      if (!p) throw new Error("no-payload");
      return { email: p.email, email_verified: p.email_verified, nonce: p.nonce, sub: p.sub };
    },
    async refreshAccessToken(refreshToken) {
      const res = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: "refresh_token",
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (body.error === "invalid_grant") throw new InvalidGrantError();
        const err = new Error("token-refresh-failed") as Error & { code: number };
        err.code = res.status;
        throw err;
      }
      const body = (await res.json()) as { access_token?: string };
      if (!body.access_token) throw new Error("no-access-token");
      return body.access_token;
    },
    async revoke(token) {
      const res = await fetch(REVOKE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }),
      });
      // 400 = token już nieważny; to też oznacza, że dostępu nie ma.
      if (!res.ok && res.status !== 400) {
        const err = new Error("revoke-failed") as Error & { code: number };
        err.code = res.status;
        throw err;
      }
    },
  };
}
