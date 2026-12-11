import { beforeEach, describe, expect, it } from "vitest";
import type { GoogleOAuth, IdTokenClaims } from "@/lib/auth/google";
import { finishLogin, startLogin } from "@/lib/auth/login-flow";
import { hashSessionId } from "@/lib/session";
import { MemorySessionStore } from "@/lib/store/memory";
import { testConfig } from "../helpers";

const cfg = testConfig();

function fakeGoogle(claims: (nonce: string) => IdTokenClaims): GoogleOAuth & { nonce: string } {
  const g = {
    nonce: "",
    async exchangeCode() {
      return { idToken: "id-token" };
    },
    async verifyIdToken() {
      return claims(g.nonce);
    },
    async refreshAccessToken() {
      return "access";
    },
    async revoke() {},
  };
  return g;
}

describe("logowanie Google", () => {
  let store: MemorySessionStore;
  let hash: string;

  beforeEach(async () => {
    store = new MemorySessionStore();
    const { cookieId, url } = await startLogin(store, cfg);
    hash = hashSessionId(cookieId);
    const u = new URL(url);
    expect(u.searchParams.get("scope")).toBe("openid email");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("redirect_uri")).toBe(`${cfg.appOrigin}/api/auth/callback`);
  });

  async function finish(claims: (nonce: string) => IdTokenClaims, state?: string) {
    const session = (await store.get(hash))!;
    const google = fakeGoogle(claims);
    google.nonce = session.oauth!.nonce;
    return finishLogin({ store, cfg, google }, { hash, session, code: "kod", state: state ?? session.oauth!.state });
  }

  it("adres z allowlisty: nowa sesja na etapie google, stara usunięta", async () => {
    const r = await finish((nonce) => ({ email: "Owner@gmail.com", email_verified: true, nonce }));
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(await store.get(hash)).toBeNull();
    const next = await store.get(hashSessionId(r.cookieId));
    expect(next?.stage).toBe("google");
    expect(next?.email).toBe("owner@gmail.com");
  });

  it("bez wymogu passkeya: samo Google daje pełną sesję", async () => {
    const session = (await store.get(hash))!;
    const google = fakeGoogle((nonce) => ({ email: "owner@gmail.com", email_verified: true, nonce }));
    google.nonce = session.oauth!.nonce;
    const r = await finishLogin({ store, cfg, google, userFor: async () => ({ uid: "u1", requirePasskey: false }) }, { hash, session, code: "kod", state: session.oauth!.state });
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.full).toBe(true);
    expect((await store.get(hashSessionId(r.cookieId)))?.stage).toBe("full");
    expect(await store.get(hash)).toBeNull();
  });

  it("bez wymogu passkeya allowlista nadal obowiązuje", async () => {
    const session = (await store.get(hash))!;
    const google = fakeGoogle((nonce) => ({ email: "intruz@gmail.com", email_verified: true, nonce }));
    google.nonce = session.oauth!.nonce;
    const r = await finishLogin({ store, cfg, google, userFor: async () => ({ uid: "u1", requirePasskey: false }) }, { hash, session, code: "kod", state: session.oauth!.state });
    expect(r.kind).toBe("forbidden");
    expect(store.data.size).toBe(0);
  });

  it("adres spoza allowlisty: forbidden i brak sesji", async () => {
    const r = await finish((nonce) => ({ email: "intruz@gmail.com", email_verified: true, nonce }));
    expect(r.kind).toBe("forbidden");
    expect(store.data.size).toBe(0);
  });

  it("niezweryfikowany adres: forbidden", async () => {
    const r = await finish((nonce) => ({ email: "owner@gmail.com", email_verified: false, nonce }));
    expect(r.kind).toBe("forbidden");
  });

  it("zły state: invalid", async () => {
    const r = await finish((nonce) => ({ email: "owner@gmail.com", email_verified: true, nonce }), "obcy-state");
    expect(r).toEqual({ kind: "invalid", reason: "state" });
    expect(store.data.size).toBe(0);
  });

  it("zły nonce w ID tokenie: invalid", async () => {
    const r = await finish(() => ({ email: "owner@gmail.com", email_verified: true, nonce: "inny" }));
    expect(r).toEqual({ kind: "invalid", reason: "nonce" });
  });
});
