import { Firestore } from "@google-cloud/firestore";
import { describe, expect, it } from "vitest";
import { firestoreGlobalStores, firestoreStores } from "@/lib/store/firestore";
import { DEFAULT_SETTINGS } from "@/lib/store/types";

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
    const next = { ...DEFAULT_SETTINGS, vip: ["@k.pl"], exclusions: { senders: [], domains: ["bank.pl"], labels: [] }, shortGapMinutes: 5 };
    await stores.settings.put(next);
    expect(await stores.settings.get()).toEqual(next);
  });

  it("przebiegi: create jest idempotentne, claim przejmuje raz", async () => {
    const t = new Date("2026-12-10T06:50:00Z");
    const run = { id: "poranny_2026-12-10", briefId: "b1", status: "queued" as const, attempts: 0, leaseUntil: null, error: null, createdAt: t, updatedAt: t, expireAt: new Date(t.getTime() + 86400_000) };
    expect(await stores.runs.create(run)).toBe(true);
    expect(await stores.runs.create(run)).toBe(false);
    const claimed = await stores.runs.claim(run.id, t, 600_000);
    expect(claimed).toMatchObject({ status: "generating", attempts: 1 });
    expect(await stores.runs.claim(run.id, new Date(t.getTime() + 60_000), 600_000)).toBeNull();
    // Po wygaśnięciu dzierżawy ponowienie może przejąć przebieg.
    expect(await stores.runs.claim(run.id, new Date(t.getTime() + 700_000), 600_000)).toMatchObject({ attempts: 2 });
    await stores.runs.update(run.id, { status: "done" });
    expect(await stores.runs.claim(run.id, new Date(t.getTime() + 2_000_000), 600_000)).toBeNull();
  });

  it("briefy: lista od najnowszych, bez wygasłych, ze stronicowaniem", async () => {
    const base = new Date("2026-12-10T07:00:00Z");
    const mk = (id: string, minutes: number, expired = false) => ({
      id,
      runId: id,
      trigger: "manual" as const,
      kind: "full" as const,
      slot: null,
      status: "done" as const,
      createdAt: new Date(base.getTime() + minutes * 60_000),
      expireAt: expired ? new Date(base.getTime() - 1) : new Date(base.getTime() + 86400_000),
      window: { mailsFrom: base, calendarFrom: base, calendarTo: base },
      accounts: [],
      content: null,
      calendar: null,
      refs: { m1: { accountId: "a", threadId: "t", subject: "s", from: "f" } },
      screenText: null,
      script: null,
      source: null,
      fallbackReason: null,
      model: null,
      usage: null,
      stats: null,
      error: null,
    });
    for (const b of [mk("bA", 1), mk("bB", 2), mk("bC", 3, true), mk("bD", 4)]) await stores.briefs.create(b);
    const page = await stores.briefs.list({ limit: 2, now: base });
    expect(page.map((b) => b.id)).toEqual(["bD", "bB"]);
    const older = await stores.briefs.list({ limit: 2, before: page[1].createdAt, now: base });
    expect(older.map((b) => b.id)).toEqual(["bA"]);
    const got = await stores.briefs.get("bA");
    expect(got?.window.mailsFrom).toBeInstanceOf(Date);
    expect(got?.refs.m1.threadId).toBe("t");
  });
});

describe.skipIf(!enabled)("Firestore: harmonogram i powiadomienia", () => {
  const db = new Firestore({ projectId: "demo-brief", ignoreUndefinedProperties: true });
  const stores = firestoreStores(db);
  const now = new Date("2026-12-09T08:00:00Z");

  it("sloty: zapis, lista, usunięcie", async () => {
    const s = { id: "rano", label: "Poranny", time: "07:00", days: [1, 2, 3], enabled: true, type: "full" as const, windowHours: 24, createdAt: now };
    await stores.slots.put(s);
    await stores.slots.put({ ...s, id: "wieczor", time: "19:00", type: "calendar" as const });
    expect((await stores.slots.get("rano"))?.createdAt).toBeInstanceOf(Date);
    expect((await stores.slots.list()).map((x) => x.id).sort()).toEqual(["rano", "wieczor"]);
    await stores.slots.delete("wieczor");
    expect(await stores.slots.get("wieczor")).toBeNull();
  });

  it("subskrypcje push: zapis, aktualizacja, usunięcie", async () => {
    await stores.push.put({ id: "p1", endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "B", auth: "a" }, deviceLabel: "Pixel", createdAt: now, lastOkAt: null });
    await stores.push.update("p1", { lastOkAt: now });
    const list = await stores.push.list();
    expect(list.find((p) => p.id === "p1")?.lastOkAt?.getTime()).toBe(now.getTime());
    await stores.push.delete("p1");
    expect((await stores.push.list()).find((p) => p.id === "p1")).toBeUndefined();
  });
});

describe.skipIf(!enabled)("Firestore: oczekujące akcje i rozmowy (etap 6)", () => {
  const db = new Firestore({ projectId: "demo-brief", ignoreUndefinedProperties: true });
  const stores = firestoreStores(db);
  const now = new Date("2026-12-09T08:00:00Z");
  const action = (id: string) => ({
    id,
    tool: "delete_event" as const,
    accountId: "a",
    args: { calendarId: "primary", eventId: "e" },
    summary: "Usunąć",
    warning: null,
    destructive: true,
    confirmationsNeeded: 2 as const,
    confirmationsGiven: 0,
    status: "pending" as const,
    sessionHash: "s",
    conversationId: "c",
    result: null,
    createdAt: now,
    expireAt: new Date(now.getTime() + 300_000),
  });

  it("przejście w transakcji: równoległe potwierdzenia liczą się raz", async () => {
    await stores.actions.create(action("x1"));
    const step = (r: { confirmationsGiven: number }) => (r.confirmationsGiven === 0 ? { confirmationsGiven: 1 } : { refuse: "stale-step" });
    const results = await Promise.all([stores.actions.transition("x1", step), stores.actions.transition("x1", step)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const got = await stores.actions.get("x1");
    expect(got?.confirmationsGiven).toBe(1);
    expect(got?.expireAt).toBeInstanceOf(Date);
    expect((await stores.actions.transition("nope", () => ({}))).ok).toBe(false);
  });

  it("rozmowa: zapis i odczyt", async () => {
    await stores.conversations.put({ id: "c1", sessionHash: "s", messagesJson: "[]", refsJson: "{}", actionIds: ["x1"], createdAt: now, updatedAt: now, expireAt: now });
    const c = await stores.conversations.get("c1");
    expect(c?.actionIds).toEqual(["x1"]);
    expect(c?.expireAt).toBeInstanceOf(Date);
  });
});

describe.skipIf(!enabled)("Firestore: zakładanie kont i limity", () => {
  const db = new Firestore({ projectId: "demo-brief", ignoreUndefinedProperties: true });
  const global = firestoreGlobalStores(db);
  const now = new Date("2026-12-18T08:00:00Z");

  it("wnioski: create jest jednorazowe, lista po dacie, usunięcie", async () => {
    const rec = {
      id: "r1",
      email: "jan@gmail.com",
      firstName: "Jan",
      lastName: "K",
      phone: null,
      company: null,
      purpose: null,
      consents: { privacyVersion: "v", termsVersion: "v", at: now },
      createdAt: now,
      expireAt: new Date(now.getTime() + 1000),
    };
    expect(await global.registrations.create(rec)).toBe(true);
    expect(await global.registrations.create(rec)).toBe(false);
    const [got] = await global.registrations.list();
    expect(got.consents.at).toBeInstanceOf(Date);
    await global.registrations.delete("r1");
    expect(await global.registrations.get("r1")).toBeNull();
  });

  it("ustawienia rejestracji i dzienne liczniki", async () => {
    expect(await global.registrationConfig.get()).toBeNull();
    await global.registrationConfig.put({ open: true, maxUsers: 7 });
    expect(await global.registrationConfig.get()).toEqual({ open: true, maxUsers: 7 });
    expect(await global.usage.get("u1", "2026-12-18")).toEqual({ briefs: 0, audioSeconds: 0, questions: 0 });
    await Promise.all([global.usage.add("u1", "2026-12-18", "questions", 1, now), global.usage.add("u1", "2026-12-18", "questions", 1, now)]);
    expect((await global.usage.get("u1", "2026-12-18")).questions).toBe(2);
  });

  it("użytkownik: update i usunięcie całej przestrzeni; passkeye użytkownika", async () => {
    await global.users.put({ id: "u_del", emails: ["a@b.pl"], role: "user", features: { pers: false }, createdAt: now });
    await global.users.update("u_del", { status: "blocked", blockedAt: now });
    expect((await global.users.get("u_del"))?.status).toBe("blocked");
    await db.collection("users").doc("u_del").collection("notes").doc("n1").set({ text: "x" });
    await global.users.deleteAll("u_del");
    expect(await global.users.get("u_del")).toBeNull();
    expect((await db.collection("users").doc("u_del").collection("notes").get()).size).toBe(0);
    await global.passkeys.add({ id: "pk-del", uid: "u_del", publicKey: "x", counter: 0, createdAt: now } as never);
    expect(await global.passkeys.deleteFor("u_del")).toBe(1);
    expect(await global.passkeys.get("pk-del")).toBeNull();
  });
});
