import { beforeEach, describe, expect, it, vi } from "vitest";
import { startLogin } from "@/lib/auth/login-flow";
import { hashSessionId } from "@/lib/session";
import type { Stores } from "@/lib/store/types";
import { ORIGIN, request, useTestEnv } from "../helpers";

let claimsEmail = "intruz@gmail.com";
let expectedNonce = "";
vi.mock("@/lib/auth/google", async (orig) => {
  const actual = await orig<typeof import("@/lib/auth/google")>();
  return {
    ...actual,
    googleOAuth: () => ({
      exchangeCode: async () => ({ idToken: "t" }),
      verifyIdToken: async () => ({ email: claimsEmail, email_verified: true, nonce: expectedNonce }),
    }),
  };
});

const { POST } = await import("@/app/api/auth/finish/route");

describe("POST /api/auth/finish", () => {
  let stores: Stores;
  let cookie: string;
  let state: string;

  beforeEach(async () => {
    const env = useTestEnv();
    stores = env.stores;
    const s = await startLogin(stores.sessions, env.cfg);
    cookie = s.cookieId;
    const rec = (await stores.sessions.get(hashSessionId(cookie)))!;
    state = rec.oauth!.state;
    expectedNonce = rec.oauth!.nonce;
  });

  function finishReq(origin = ORIGIN) {
    return request("/api/auth/finish", {
      method: "POST",
      cookie,
      headers: { origin, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code: "kod", state }).toString(),
    });
  }

  it("konto spoza allowlisty dostaje 403 i skasowane ciasteczko", async () => {
    claimsEmail = "intruz@gmail.com";
    const res = await POST(finishReq());
    expect(res.status).toBe(403);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(await stores.sessions.get(hashSessionId(cookie))).toBeNull();
  });

  it("konto z allowlisty: domyślnie od razu do aplikacji (samo Google)", async () => {
    claimsEmail = "biuro@firma.net";
    const res = await POST(finishReq());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/`);
    expect(res.headers.get("set-cookie")!).toMatch(/^__session=/);
  });

  it("z wymogiem passkeya konto z allowlisty przechodzi do passkeya", async () => {
    await stores.settings.put({ ...(await stores.settings.get()), requirePasskey: true });
    claimsEmail = "biuro@firma.net";
    const res = await POST(finishReq());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/passkey`);
    const setCookie = res.headers.get("set-cookie")!;
    expect(setCookie).toMatch(/^__session=/);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    expect(setCookie).toContain("Secure");
  });

  it("powrót z podłączania konta (pełna sesja) prowadzi do /konta i nie zmienia sesji", async () => {
    const { createSession } = await import("@/lib/session");
    const { startConnect } = await import("@/lib/accounts/connect");
    const { getConfig } = await import("@/lib/config");
    const full = await createSession(stores.sessions, getConfig(), { stage: "full", email: "owner@gmail.com" });
    await startConnect(stores.sessions, getConfig(), full.hash);
    const st = (await stores.sessions.get(full.hash))!.oauth!.state;
    const res = await POST(
      request("/api/auth/finish", {
        method: "POST",
        cookie: full.id,
        headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ code: "kod", state: st }).toString(),
      }),
    );
    expect(res.status).toBe(303);
    // Ten fałszywy Google nie zwraca refresh tokenu, więc wynikiem jest błąd, ale już na stronie kont.
    expect(res.headers.get("location")).toBe(`${ORIGIN}/konta?wynik=blad`);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect((await stores.sessions.get(full.hash))!.stage).toBe("full");
  });

  it("obcy Origin dostaje 403", async () => {
    const res = await POST(finishReq("https://evil.example"));
    expect(res.status).toBe(403);
  });
});
