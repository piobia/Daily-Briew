import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { accessTokenFor } from "@/lib/accounts/access";
import { decryptToken, encryptToken } from "@/lib/crypto/envelope";
import { localKms } from "@/lib/crypto/kms";
import { MemoryUserKeyStore, USER_KEY_VERSION, UserKeyring, userKms } from "@/lib/crypto/user-keys";
import { memoryStores } from "@/lib/store/memory";
import type { AccountRecord } from "@/lib/store/types";
import { fakeGoogle } from "../fakes";

let base: ReturnType<typeof localKms>;
let keyStore: MemoryUserKeyStore;
let ring: UserKeyring;

beforeEach(() => {
  base = localKms(randomBytes(32));
  keyStore = new MemoryUserKeyStore();
  ring = new UserKeyring(keyStore, localKms(randomBytes(32)));
});

describe("klucze użytkowników", () => {
  it("token zaszyfrowany kluczem użytkownika odczyta tylko ten użytkownik", async () => {
    const anna = userKms(ring, "anna", base);
    const t = await encryptToken(anna, "1//sekret", "acc1");
    expect(t.keyVersion).toBe(USER_KEY_VERSION);
    expect(await decryptToken(anna, t, "acc1")).toBe("1//sekret");
    await expect(decryptToken(userKms(ring, "owner", base), t, "acc1")).rejects.toThrow();
    await expect(decryptToken(anna, t, "acc2")).rejects.toThrow();
    // Zwykły KMS (bez klucza użytkownika) też nie odczyta.
    await expect(decryptToken(base, t, "acc1")).rejects.toThrow();
  });

  it("klucz powstaje raz, w bazie leży tylko jego opakowana postać", async () => {
    const k1 = await ring.keyFor("anna");
    const k2 = await new UserKeyring(keyStore, (ring as unknown as { kms: ReturnType<typeof localKms> }).kms).keyFor("anna");
    expect(k1.equals(k2)).toBe(true);
    expect(keyStore.data.size).toBe(1);
    expect(keyStore.data.get("anna")!.wrapped).not.toContain(k1.toString("base64"));
    expect((await ring.keyFor("owner")).equals(k1)).toBe(false);
  });

  it("stary token (KMS) odczytuje się dalej i przy pierwszym użyciu przechodzi na klucz użytkownika", async () => {
    const stores = memoryStores();
    const old = await encryptToken(base, "1//stary", "acc1");
    await stores.accounts.put({ id: "acc1", token: old, status: "ok" } as unknown as AccountRecord);
    const google = fakeGoogle();
    const kms = userKms(ring, "owner", base);
    expect(await accessTokenFor({ kms, google, accounts: stores.accounts }, (await stores.accounts.get("acc1"))!)).toBe("access-token");
    expect(google.lastRefresh).toBe("1//stary");
    const after = (await stores.accounts.get("acc1"))!;
    expect(after.token.keyVersion).toBe(USER_KEY_VERSION);
    expect(after.tokenV0).toEqual(old);
    expect(await decryptToken(kms, after.token, "acc1")).toBe("1//stary");
    // Wycofanie: stara postać nadal działa zwykłym KMS.
    expect(await decryptToken(base, after.tokenV0!, "acc1")).toBe("1//stary");
  });

  it("bez kluczy użytkowników nic się nie zmienia", async () => {
    const stores = memoryStores();
    const old = await encryptToken(base, "1//stary", "acc1");
    await stores.accounts.put({ id: "acc1", token: old, status: "ok" } as unknown as AccountRecord);
    await accessTokenFor({ kms: base, google: fakeGoogle(), accounts: stores.accounts }, (await stores.accounts.get("acc1"))!);
    expect((await stores.accounts.get("acc1"))!.token).toEqual(old);
  });
});

describe("wybór klucza po użytkowniku z magazynów", () => {
  it("dataDeps dla magazynów użytkownika używa jego klucza, dla innych zwykłego KMS", async () => {
    const { setKmsForTests, setKeyringForTests } = await import("@/lib/crypto");
    const { setConfigForTests } = await import("@/lib/config");
    const { dataDeps } = await import("@/lib/deps");
    const { memoryHub } = await import("@/lib/store/memory");
    const { ensureOwner } = await import("@/lib/users");
    const { testConfig } = await import("../helpers");
    const cfg = testConfig();
    setConfigForTests(cfg);
    setKmsForTests(base);
    setKeyringForTests(ring);
    const hub = memoryHub("users");
    await ensureOwner(hub.global, cfg);
    const owner = await hub.forUser("owner");
    expect(dataDeps(cfg, owner).kms.userBound).toBe(true);
    expect(dataDeps(cfg, memoryStores()).kms.userBound).toBeFalsy();
    setKeyringForTests(undefined);
    setKmsForTests(null);
  });
});
