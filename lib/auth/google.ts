import { createHash } from "node:crypto";
import { OAuth2Client } from "google-auth-library";

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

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
  return u.toString();
}

export type IdTokenClaims = { email?: string; email_verified?: boolean; nonce?: string; sub?: string };

/** Interfejs wstrzykiwany do przepływu logowania, żeby dało się go testować bez Google. */
export interface GoogleOAuth {
  exchangeCode(code: string, verifier: string, redirectUri: string): Promise<{ idToken: string; refreshToken?: string; scope?: string }>;
  verifyIdToken(idToken: string): Promise<IdTokenClaims>;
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
  };
}
