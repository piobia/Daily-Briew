import { beforeEach, describe, expect, it } from "vitest";
import { requireSession } from "@/lib/guard";
import { createSession } from "@/lib/session";
import type { Stores } from "@/lib/store/types";
import type { AppConfig } from "@/lib/config";
import { ORIGIN, request, useTestEnv } from "../helpers";
import { GET as sessionGET } from "@/app/api/session/route";
import { POST as loginOptionsPOST } from "@/app/api/auth/passkey/login-options/route";

describe("autoryzacja endpointów", () => {
  let stores: Stores;
  let cfg: AppConfig;
  beforeEach(() => {
    ({ stores, cfg } = useTestEnv());
  });

  it("bez sesji: 401", async () => {
    const res = await sessionGET(request("/api/session"));
    expect(res.status).toBe(401);
  });

  it("sesja wstępna (przed Google) nie ma dostępu: 403", async () => {
    const s = await createSession(stores.sessions, cfg, { stage: "pre" });
    const res = await sessionGET(request("/api/session", { cookie: s.id }));
    expect(res.status).toBe(403);
  });

  it("pełna sesja nie może ponownie przejść logowania passkeyem: 403", async () => {
    const s = await createSession(stores.sessions, cfg, { stage: "full", email: "owner@gmail.com" });
    const res = await loginOptionsPOST(
      request("/api/auth/passkey/login-options", { method: "POST", cookie: s.id, headers: { origin: ORIGIN, "x-csrf-token": s.record.csrfToken } }),
    );
    expect(res.status).toBe(403);
  });

  describe("CSRF", () => {
    async function post(headers: Record<string, string>) {
      const s = await createSession(stores.sessions, cfg, { stage: "full", email: "owner@gmail.com" });
      const h = { ...headers };
      if (h["x-csrf-token"] === "<valid>") h["x-csrf-token"] = s.record.csrfToken;
      return requireSession(request("/api/x", { method: "POST", cookie: s.id, headers: h }), { stages: ["full"] });
    }

    it("bez tokenu: 403", async () => {
      const r = await post({ origin: ORIGIN });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.response.status).toBe(403);
    });

    it("zły token: 403", async () => {
      const r = await post({ origin: ORIGIN, "x-csrf-token": "zly" });
      expect(r.ok).toBe(false);
    });

    it("obcy Origin z dobrym tokenem: 403", async () => {
      const r = await post({ origin: "https://evil.example", "x-csrf-token": "<valid>" });
      expect(r.ok).toBe(false);
    });

    it("Sec-Fetch-Site cross-site: 403", async () => {
      const r = await post({ origin: ORIGIN, "sec-fetch-site": "cross-site", "x-csrf-token": "<valid>" });
      expect(r.ok).toBe(false);
    });

    it("dobry Origin i token: przepuszcza", async () => {
      const r = await post({ origin: ORIGIN, "sec-fetch-site": "same-origin", "x-csrf-token": "<valid>" });
      expect(r.ok).toBe(true);
    });
  });

  it("GET /api/session w pełnej sesji zwraca token CSRF i nie trafia do cache", async () => {
    const s = await createSession(stores.sessions, cfg, { stage: "full", email: "owner@gmail.com" });
    const res = await sessionGET(request("/api/session", { cookie: s.id }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = await res.json();
    expect(body.csrfToken).toBe(s.record.csrfToken);
  });
});
