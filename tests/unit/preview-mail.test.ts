import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setKmsForTests } from "@/lib/crypto";
import { encryptToken } from "@/lib/crypto/envelope";
import { DEFAULT_SETTINGS, type Stores } from "@/lib/store/types";
import { fakeFetch, fakeGoogle, testKms } from "../fakes";
import { apiRequest, fullSession, useTestEnv } from "../helpers";

const google = fakeGoogle();
vi.mock("@/lib/auth/google", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/google")>()), googleOAuth: () => google }));
const route = await import("@/app/api/preview/mail/route");

const kms = testKms();
const b64 = (s: string) => Buffer.from(s).toString("base64url");

describe("podgląd: treść maila w aplikacji", () => {
  let stores: Stores;
  let s: { cookie: string; csrf: string };

  beforeEach(async () => {
    const env = useTestEnv();
    stores = env.stores;
    setKmsForTests(kms);
    s = await fullSession(stores, env.cfg);
    await stores.accounts.put({
      id: "acc1", email: "a@b.pl", googleSub: "x", label: "Firma", color: "#000", token: await encryptToken(kms, "1//r", "acc1"),
      grantedScopes: [], calendars: [], gmailLabels: [], metadataOnly: false, status: "ok", lastBriefAt: null, createdAt: new Date(), updatedAt: new Date(),
    });
    vi.stubGlobal(
      "fetch",
      fakeFetch([
        [/\/labels$/, { labels: [{ id: "INBOX", name: "INBOX", type: "system" }] }],
        [/\/messages\/g1\?format=full/, { id: "g1", threadId: "t1", labelIds: ["INBOX"], payload: { mimeType: "text/plain", headers: [{ name: "From", value: "Anna <anna@klient.pl>" }, { name: "Subject", value: "Oferta" }], body: { data: b64("Pełna treść oferty") } } }],
      ]),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const get = () => route.GET(apiRequest("/api/preview/mail?konto=acc1&id=g1", s));

  it("zwraca treść", async () => {
    const r = await get();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ text: "Pełna treść oferty" });
  });

  it("mail wykluczony: 403 bez treści", async () => {
    await stores.settings.put({ ...DEFAULT_SETTINGS, exclusions: { senders: [], domains: ["klient.pl"], labels: [] } });
    const r = await get();
    expect(r.status).toBe(403);
    expect(JSON.stringify(await r.json())).not.toContain("oferty");
  });

  it("konto „tylko metadane”: 403", async () => {
    await stores.accounts.update("acc1", { metadataOnly: true });
    expect((await get()).status).toBe(403);
  });

  it("złe parametry: 400", async () => {
    expect((await route.GET(apiRequest("/api/preview/mail?konto=../x&id=g1", s))).status).toBe(400);
  });
});
