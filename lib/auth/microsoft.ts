import { pkceChallenge } from "./google";

/**
 * Etap 4: OAuth Microsoft (Entra, punkt „common”: konta osobiste Outlook.com i firmowe).
 * Bez biblioteki MSAL: zwykłe wywołania HTTP, jak przy Google. Tożsamość konta bierzemy z Graph /me
 * (token prosto z punktu tokenów, po TLS, z naszym sekretem), więc nie weryfikujemy id_token.
 */
export const MS_AUTHORITY = "https://login.microsoftonline.com/common/oauth2/v2.0";

export class MicrosoftInvalidGrantError extends Error {
  constructor() {
    super("invalid-grant");
    this.name = "InvalidGrantError";
  }
}

export type MsTokens = { accessToken: string; refreshToken: string | null; scope: string };

export interface MicrosoftOAuth {
  readonly clientId: string;
  exchangeCode(code: string, verifier: string, redirectUri: string): Promise<MsTokens>;
  /** Microsoft wydaje przy odświeżeniu nowy refresh token (rotacja); stary wygasa po swoich 90 dniach. */
  refresh(refreshToken: string, scopes: string[]): Promise<MsTokens>;
}

export function buildMicrosoftAuthUrl(p: { clientId: string; redirectUri: string; scopes: string[]; state: string; verifier: string; loginHint?: string }) {
  const q = new URLSearchParams({
    client_id: p.clientId,
    response_type: "code",
    redirect_uri: p.redirectUri,
    response_mode: "query",
    scope: p.scopes.join(" "),
    state: p.state,
    code_challenge: pkceChallenge(p.verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  if (p.loginHint) q.set("login_hint", p.loginHint);
  return `${MS_AUTHORITY}/authorize?${q}`;
}

async function tokenCall(fetcher: typeof fetch, body: Record<string, string>): Promise<MsTokens> {
  const res = await fetcher(`${MS_AUTHORITY}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
  if (!res.ok) {
    const b = (await res.json().catch(() => ({}))) as { error?: string };
    if (b.error === "invalid_grant" || b.error === "interaction_required") throw new MicrosoftInvalidGrantError();
    const err = new Error("ms-token-failed") as Error & { code: number };
    err.code = res.status;
    throw err;
  }
  const b = (await res.json()) as { access_token?: string; refresh_token?: string; scope?: string };
  if (!b.access_token) throw new Error("no-access-token");
  return { accessToken: b.access_token, refreshToken: b.refresh_token ?? null, scope: b.scope ?? "" };
}

export function microsoftOAuth(clientId: string, clientSecret: string, fetcher: typeof fetch = fetch): MicrosoftOAuth {
  return {
    clientId,
    exchangeCode: (code, verifier, redirectUri) =>
      tokenCall(fetcher, { client_id: clientId, client_secret: clientSecret, grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier }),
    refresh: (refreshToken, scopes) =>
      tokenCall(fetcher, { client_id: clientId, client_secret: clientSecret, grant_type: "refresh_token", refresh_token: refreshToken, scope: scopes.join(" ") }),
  };
}
