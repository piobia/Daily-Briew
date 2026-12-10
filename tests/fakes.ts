import { randomBytes } from "node:crypto";
import { InvalidGrantError, type GoogleOAuth, type IdTokenClaims } from "@/lib/auth/google";
import { localKms } from "@/lib/crypto/kms";

export const testKms = () => localKms(randomBytes(32));

/** Fałszywy Google: wymiana kodu, ID token, odświeżanie i revoke bez sieci. */
export function fakeGoogle(opts: { claims?: Partial<IdTokenClaims>; refreshToken?: string | null; scope?: string } = {}) {
  const g = {
    nonce: "",
    revoked: [] as string[],
    invalidGrant: false,
    lastRefresh: "",
    async exchangeCode() {
      return {
        idToken: "id-token",
        refreshToken: opts.refreshToken === null ? undefined : (opts.refreshToken ?? "1//refresh-secret"),
        scope:
          opts.scope ??
          "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/gmail.send",
      };
    },
    async verifyIdToken(): Promise<IdTokenClaims> {
      return { email: "biuro@certisec.net", email_verified: true, sub: "sub-123", nonce: g.nonce, ...opts.claims };
    },
    async refreshAccessToken(rt: string) {
      g.lastRefresh = rt;
      if (g.invalidGrant) throw new InvalidGrantError();
      return "access-token";
    },
    async revoke(t: string) {
      g.revoked.push(t);
    },
  };
  return g satisfies GoogleOAuth & Record<string, unknown>;
}

/** Fałszywe API Google: odpowiedzi wybierane po fragmencie adresu. */
export function fakeFetch(routes: [RegExp, unknown][], calls: string[] = []) {
  const f = async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(url);
    const hit = routes.find(([re]) => re.test(url));
    if (!hit) return new Response("{}", { status: 404 });
    const body = hit[1];
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(typeof body === "function" ? body(url) : body), { status: 200 });
  };
  return f as typeof fetch;
}
