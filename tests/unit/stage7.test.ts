import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setKmsForTests } from "@/lib/crypto";
import { encryptToken } from "@/lib/crypto/envelope";
import { setBriefDepsForTests } from "@/lib/deps";
import { log } from "@/lib/log";
import { hitLimit, LIMITS } from "@/lib/security/ratelimit";
import type { BriefRecord } from "@/lib/brief/types";
import type { AccountRecord, Stores } from "@/lib/store/types";
import { wipeAll } from "@/lib/wipe";
import { fakeGoogle, testKms } from "../fakes";
import { apiRequest, fullSession, request, useTestEnv } from "../helpers";

const dataRoute = await import("@/app/api/data/route");
const loginRoute = await import("@/app/api/auth/login/route");

const kms = testKms();
let env: ReturnType<typeof useTestEnv>;
let stores: Stores;

beforeEach(() => {
  env = useTestEnv();
  stores = env.stores;
  setKmsForTests(kms);
  setBriefDepsForTests({});
});

async function seedAccount(id: string) {
  const at = new Date(2026, 0, 1);
  const rec: AccountRecord = {
    id, email: `${id}@example.pl`, googleSub: `sub-${id}`, label: id, color: "#000",
    token: await encryptToken(kms, "1//refresh", id), grantedScopes: [], calendars: [], gmailLabels: [],
    metadataOnly: false, status: "ok", lastBriefAt: null, createdAt: at, updatedAt: at,
  };
  await stores.accounts.put(rec);
}

describe("limity żądań", () => {
  it("po przekroczeniu limitu: odmowa z czasem do odczekania; nowe okno liczy od zera", async () => {
    const now = new Date(2026, 11, 9, 12, 0, 0);
    const { max, windowSec } = LIMITS.generate;
    for (let i = 0; i < max; i++) expect((await hitLimit(stores, "generate", "s1", now)).ok).toBe(true);
    const over = await hitLimit(stores, "generate", "s1", now);
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.retryAfterSec).toBeGreaterThan(0);
    // Inny klucz ma własny licznik.
    expect((await hitLimit(stores, "generate", "s2", now)).ok).toBe(true);
    expect((await hitLimit(stores, "generate", "s1", new Date(now.getTime() + windowSec * 1000))).ok).toBe(true);
  });

  it("awaria licznika nie blokuje aplikacji", async () => {
    const broken = { ...stores, limits: { hit: async () => Promise.reject(new Error("firestore down")) } };
    expect((await hitLimit(broken, "api", "x")).ok).toBe(true);
  });

  it("logowanie bez sesji: limit po adresie IP zwraca 429", async () => {
    const req = () => request("/api/auth/login", { headers: { "x-forwarded-for": "203.0.113.7" } });
    let last = 0;
    for (let i = 0; i <= LIMITS.auth.max; i++) last = (await loginRoute.GET(req())).status;
    expect(last).toBe(429);
    // Inny adres przechodzi.
    expect((await loginRoute.GET(request("/api/auth/login", { headers: { "x-forwarded-for": "198.51.100.1" } }))).status).not.toBe(429);
  });
});

describe("wyczyść wszystko", () => {
  it("odłącza konta (z unieważnieniem tokenu), usuwa briefy, rozmowy, akcje i subskrypcje; zostawia sesje i ustawienia", async () => {
    await seedAccount("acc1");
    await seedAccount("acc2");
    const now = new Date();
    await stores.briefs.create({ id: "b1", createdAt: now, expireAt: new Date(now.getTime() + 86400_000), status: "done" } as unknown as BriefRecord);
    await stores.push.put({ id: "p1", endpoint: "https://push.example/1", keys: { p256dh: "x", auth: "y" }, createdAt: now } as never);
    const settingsBefore = await stores.settings.get();
    const google = fakeGoogle();
    const revoke = vi.spyOn(google, "revoke");
    const s = await fullSession(stores, env.cfg);
    const r = await wipeAll({ stores, data: { kms, google, accounts: stores.accounts, fetcher: fetch }, audio: null });
    expect(r.accounts).toBe(2);
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(await stores.accounts.list()).toEqual([]);
    expect(await stores.briefs.get("b1")).toBeNull();
    expect(await stores.push.list()).toEqual([]);
    expect(await stores.sessions.get(s.hash)).not.toBeNull();
    expect(await stores.settings.get()).toEqual(settingsBefore);
  });

  it("endpoint wymaga wpisania USUŃ", async () => {
    await seedAccount("acc1");
    const s = await fullSession(stores, env.cfg);
    expect((await dataRoute.DELETE(apiRequest("/api/data", s, "DELETE", { confirm: "tak" }))).status).toBe(400);
    expect(await stores.accounts.list()).toHaveLength(1);
    // Bez sesji: odmowa.
    expect((await dataRoute.DELETE(request("/api/data", { method: "DELETE" }))).status).toBeGreaterThanOrEqual(401);
  });
});

describe("logi bez treści", () => {
  it("filtr logów przepuszcza tylko znane pola (bez treści, adresów i tokenów)", () => {
    const out: string[] = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((s) => (out.push(String(s)), true));
    const spyLog = vi.spyOn(console, "log").mockImplementation((s) => void out.push(String(s)));
    log("INFO", "test.event", { reason: "ok", body: "TREŚĆ MAILA", email: "anna@klient.pl", token: "ya29.SEKRET", subject: "Temat" } as never);
    spy.mockRestore();
    spyLog.mockRestore();
    const text = out.join("");
    expect(text).toContain("test.event");
    for (const secret of ["TREŚĆ MAILA", "anna@klient.pl", "ya29.SEKRET", "Temat"]) expect(text).not.toContain(secret);
  });

  it("w kodzie aplikacji nie ma console.* poza modułem logów", () => {
    const bad: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(f) && !p.endsWith(join("lib", "log.ts")) && /\bconsole\.(log|info|warn|error|debug)\(/.test(readFileSync(p, "utf8"))) bad.push(p);
      }
    };
    walk("lib");
    walk("app");
    expect(bad).toEqual([]);
  });
});
