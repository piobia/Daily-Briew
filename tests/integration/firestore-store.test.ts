import { Firestore } from "@google-cloud/firestore";
import { describe, expect, it } from "vitest";
import { firestoreStores } from "@/lib/store/firestore";

/** Uruchamiane przez `npm run test:emulator` (emulator Firestore). */
const enabled = !!process.env.FIRESTORE_EMULATOR_HOST;

describe.skipIf(!enabled)("Firestore: sesje i passkeye", () => {
  const db = new Firestore({ projectId: "demo-brief", ignoreUndefinedProperties: true });
  const stores = firestoreStores(db);
  const now = new Date("2026-12-09T08:00:00Z");

  it("zapisuje i odczytuje sesję z datami", async () => {
    const rec = {
      stage: "google" as const,
      email: "owner@gmail.com",
      csrfToken: "t",
      oauth: null,
      webauthn: { challenge: "c", kind: "register" as const, createdAt: now },
      createdAt: now,
      lastSeenAt: now,
      expireAt: new Date(now.getTime() + 600_000),
    };
    await stores.sessions.create("h1", rec);
    const got = await stores.sessions.get("h1");
    expect(got?.expireAt).toBeInstanceOf(Date);
    expect(got?.webauthn?.createdAt.getTime()).toBe(now.getTime());
    await expect(stores.sessions.create("h1", rec)).rejects.toThrow();
    await stores.sessions.update("h1", { stage: "full" });
    expect((await stores.sessions.get("h1"))?.stage).toBe("full");
    await stores.sessions.delete("h1");
    expect(await stores.sessions.get("h1")).toBeNull();
  });

  it("passkeye: dodanie, lista, licznik", async () => {
    await stores.passkeys.add({ id: "c1", publicKey: "AA", counter: 0, transports: ["internal"], deviceLabel: "Android", createdAt: now });
    await stores.passkeys.updateCounter("c1", 5);
    const list = await stores.passkeys.list();
    expect(list.find((p) => p.id === "c1")?.counter).toBe(5);
  });
  it("konta: zapis, aktualizacja, lista po dacie, usunięcie", async () => {
    const base = {
      email: "a@x.pl",
      googleSub: "s",
      label: "Firma",
      color: "#4f46e5",
      token: { ciphertext: "c", iv: "i", tag: "t", wrappedDek: "w", keyVersion: "k" },
      grantedScopes: [],
      calendars: [{ id: "primary", name: "Główny", primary: true, selected: true }],
      gmailLabels: [],
      metadataOnly: false,
      status: "ok" as const,
      lastBriefAt: null,
      updatedAt: now,
    };
    await stores.accounts.put({ ...base, id: "a2", createdAt: new Date(now.getTime() + 1000) });
    await stores.accounts.put({ ...base, id: "a1", createdAt: now });
    await stores.accounts.update("a1", { metadataOnly: true });
    const list = await stores.accounts.list();
    expect(list.map((a) => a.id).filter((id) => id === "a1" || id === "a2")).toEqual(["a1", "a2"]);
    expect(list.find((a) => a.id === "a1")?.metadataOnly).toBe(true);
    expect(list[0].createdAt).toBeInstanceOf(Date);
    await stores.accounts.delete("a1");
    await stores.accounts.delete("a2");
    expect(await stores.accounts.get("a1")).toBeNull();
  });

  it("ustawienia: domyślne wartości i zapis", async () => {
    const s = await stores.settings.get();
    expect(s.shortGapMinutes).toBeGreaterThanOrEqual(0);
    await stores.settings.put({ vip: ["@k.pl"], exclusions: { senders: [], domains: ["bank.pl"], labels: [] }, shortGapMinutes: 5 });
    expect(await stores.settings.get()).toEqual({ vip: ["@k.pl"], exclusions: { senders: [], domains: ["bank.pl"], labels: [] }, shortGapMinutes: 5 });
  });
});
