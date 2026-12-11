import { describe, expect, it } from "vitest";
import { canRegister, currentPasskeys, verifyAuthentication } from "@/lib/auth/passkey";
import { createSession } from "@/lib/session";
import { memoryStores } from "@/lib/store/memory";
import { testConfig } from "../helpers";

const cfg = testConfig();
const rpId = new URL(cfg.appOrigin).hostname;
const passkey = { id: "cred1", publicKey: "AA", counter: 0, transports: [], deviceLabel: "Android", createdAt: new Date(), rpId };

describe("zasady passkeya", () => {
  it("po samym Google można zarejestrować passkey tylko, gdy żadnego jeszcze nie ma", async () => {
    const stores = memoryStores();
    const s = await createSession(stores.sessions, cfg, { stage: "google", email: "owner@gmail.com" });
    expect(await canRegister(stores, cfg, s.record)).toBe(true);
    await stores.passkeys.add(passkey);
    expect(await canRegister(stores, cfg, s.record)).toBe(false);
  });

  it("pełna sesja może dodać kolejne urządzenie", async () => {
    const stores = memoryStores();
    await stores.passkeys.add(passkey);
    const s = await createSession(stores.sessions, cfg, { stage: "full", email: "owner@gmail.com" });
    expect(await canRegister(stores, cfg, s.record)).toBe(true);
  });

  it("sesja wstępna nie może rejestrować", async () => {
    const stores = memoryStores();
    const s = await createSession(stores.sessions, cfg, { stage: "pre" });
    expect(await canRegister(stores, cfg, s.record)).toBe(false);
  });

  it("logowanie passkeyem bez wydanego wyzwania jest odrzucane", async () => {
    const stores = memoryStores();
    await stores.passkeys.add(passkey);
    const s = await createSession(stores.sessions, cfg, { stage: "google", email: "owner@gmail.com" });
    const r = await verifyAuthentication(stores, cfg, s.hash, s.record, { id: "cred1" } as never);
    expect(r.ok).toBe(false);
  });

  it("wygasłe wyzwanie (ponad 5 minut) jest odrzucane", async () => {
    const stores = memoryStores();
    await stores.passkeys.add(passkey);
    const s = await createSession(stores.sessions, cfg, { stage: "google", email: "owner@gmail.com" });
    const old = { ...s.record, webauthn: { challenge: "c", kind: "authenticate" as const, createdAt: new Date(Date.now() - 6 * 60_000) } };
    const r = await verifyAuthentication(stores, cfg, s.hash, old, { id: "cred1" } as never);
    expect(r.ok).toBe(false);
  });

  it("passkey ze starej domeny się nie liczy: po Google można utworzyć nowy", async () => {
    const stores = memoryStores();
    await stores.passkeys.add({ ...passkey, id: "old1", rpId: undefined });
    await stores.passkeys.add({ ...passkey, id: "old2", rpId: "dailybriew.certisec.net" });
    expect(await currentPasskeys(stores, cfg)).toHaveLength(0);
    const s = await createSession(stores.sessions, cfg, { stage: "google", email: "owner@gmail.com" });
    expect(await canRegister(stores, cfg, s.record)).toBe(true);
    await stores.passkeys.add(passkey);
    expect(await currentPasskeys(stores, cfg)).toHaveLength(1);
    expect(await canRegister(stores, cfg, s.record)).toBe(false);
  });
});
