import { OAuth2Client } from "google-auth-library";

export type ServiceTokenVerifier = (token: string, audience: string) => Promise<{ email?: string; email_verified?: boolean }>;

const client = new OAuth2Client();
export const googleServiceTokenVerifier: ServiceTokenVerifier = async (token, audience) => {
  const ticket = await client.verifyIdToken({ idToken: token, audience });
  const p = ticket.getPayload();
      if (!p) throw new Error("no-payload");
  return { email: p.email, email_verified: p.email_verified };
};

/**
 * Sprawdza token OIDC wystawiony przez Google dla konta serwisowego
 * Cloud Schedulera / Cloud Tasks. Zwraca kod HTTP: 200 = OK.
 */
export async function checkServiceToken(
  authorization: string | null,
  expected: { audience: string; email: string },
  verify: ServiceTokenVerifier = googleServiceTokenVerifier,
): Promise<200 | 401 | 403> {
  if (!expected.audience || !expected.email) return 403; // brak konfiguracji = zamknięte
  const m = authorization?.match(/^Bearer\s+(.+)$/i);
  if (!m) return 401;
  try {
    const claims = await verify(m[1], expected.audience);
    if (claims.email_verified !== true || claims.email?.toLowerCase() !== expected.email.toLowerCase()) return 403;
    return 200;
  } catch {
    return 401;
  }
}
