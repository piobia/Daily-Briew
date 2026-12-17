import { beforeEach, describe, expect, it } from "vitest";
import { GET as getNotes, POST as postNotes } from "@/app/api/notes/route";
import { PATCH as patchNote } from "@/app/api/notes/[id]/route";
import { GET as getBrief } from "@/app/api/briefs/[id]/route";
import { setConfigForTests, type AppConfig } from "@/lib/config";
import { requireSession } from "@/lib/guard";
import { storesForMeetingToken } from "@/lib/meeting/public-stores";
import { tokenHash } from "@/lib/meeting/request";
import { createSession } from "@/lib/session";
import { setHubForTests } from "@/lib/store";
import { NoUserSpaceError } from "@/lib/store/hub";
import { memoryHub } from "@/lib/store/memory";
import type { BriefStore, MeetingRecord, UserRecord } from "@/lib/store/types";
import { ensureOwner, OWNER_ID, resolveUid } from "@/lib/users";
import { apiRequest, request, testConfig } from "../helpers";

const user = (id: string, emails: string[], role: UserRecord["role"] = "user"): UserRecord => ({
  id,
  emails,
  role,
  features: { pers: role === "owner" },
  createdAt: new Date(),
});

let cfg: AppConfig;
let hub: ReturnType<typeof memoryHub>;

async function sessionFor(uid: string | null, email: string | null) {
  const s = await createSession(hub.global.sessions, cfg, { stage: "full", email, uid });
  return { cookie: s.id, hash: s.hash, csrf: s.record.csrfToken };
}

beforeEach(async () => {
  cfg = testConfig();
  setConfigForTests(cfg);
  hub = memoryHub("users");
  setHubForTests(hub);
  await ensureOwner(hub.global, cfg);
  await hub.global.users.put(user("anna", ["anna@example.com"]));
});

describe("izolacja danych użytkowników", () => {
  it("każdy użytkownik widzi tylko swoje notatki, cudzej nie zmieni", async () => {
    const owner = await sessionFor(OWNER_ID, "owner@gmail.com");
    const anna = await sessionFor("anna", "anna@example.com");
    const created = await postNotes(apiRequest("/api/notes", owner, "POST", { text: "Tajna notatka właściciela" }));
    const noteId = (await created.json()).items[0].id as string;

    const annaList = await (await getNotes(apiRequest("/api/notes", anna))).json();
    expect(annaList.items).toEqual([]);
    const ownerList = await (await getNotes(apiRequest("/api/notes", owner))).json();
    expect(ownerList.items.map((n: { id: string }) => n.id)).toEqual([noteId]);

    const r = await patchNote(apiRequest(`/api/notes/${noteId}`, anna, "PATCH", { done: true }), { params: Promise.resolve({ id: noteId }) });
    expect(r.status).toBe(404);
    expect((await (await hub.forUser(OWNER_ID)).notes.get(noteId))?.done).not.toBe(true);
  });

  it("brief właściciela nie jest dostępny dla innego użytkownika nawet ze znanym id", async () => {
    const ownerStores = await hub.forUser(OWNER_ID);
    const now = new Date();
    await ownerStores.briefs.create({
      id: "b-owner",
      status: "ready",
      createdAt: now,
      expireAt: new Date(now.getTime() + 86_400_000),
    } as unknown as Parameters<BriefStore["create"]>[0]);
    const anna = await sessionFor("anna", "anna@example.com");
    const r = await getBrief(apiRequest("/api/briefs/b-owner", anna), { params: Promise.resolve({ id: "b-owner" }) });
    expect(r.status).toBe(404);
    const owner = await sessionFor(OWNER_ID, "owner@gmail.com");
    const ok = await getBrief(apiRequest("/api/briefs/b-owner", owner), { params: Promise.resolve({ id: "b-owner" }) });
    expect(ok.status).toBe(200);
  });

  it("uid pochodzi z sesji: parametr uid od klienta niczego nie zmienia", async () => {
    const anna = await sessionFor("anna", "anna@example.com");
    const g = await requireSession(request(`/api/notes?uid=${OWNER_ID}`, { cookie: anna.cookie, headers: { "x-uid": OWNER_ID } }), { stages: ["full"] });
    expect(g.ok && g.uid).toBe("anna");
  });

  it("sesja sprzed zmiany (bez uid) należy do właściciela i dostaje uid zapisany na stałe", async () => {
    const old = await sessionFor(null, "biuro@firma.net");
    const g = await requireSession(request("/api/notes", { cookie: old.cookie }), { stages: ["full"] });
    expect(g.ok && g.uid).toBe(OWNER_ID);
    expect((await hub.global.sessions.get(old.hash))?.uid).toBe(OWNER_ID);
    expect((await hub.global.users.get(OWNER_ID))?.emails).toContain("biuro@firma.net");
  });

  it("sesja z adresem spoza listy i bez użytkownika dostaje odmowę", async () => {
    const s = await sessionFor(null, "obcy@example.com");
    const g = await requireSession(request("/api/notes", { cookie: s.cookie }), { stages: ["full"] });
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.response.status).toBe(403);
  });

  it("sesja wstępna (przed passkeyem) nie sięga do danych", async () => {
    const s = await createSession(hub.global.sessions, cfg, { stage: "pre" });
    const g = await requireSession(request("/api/x", { cookie: s.id }), { stages: ["pre"], csrf: false });
    expect(g.ok).toBe(true);
    if (g.ok) {
      expect(g.uid).toBeNull();
      expect(() => g.stores.accounts).toThrow();
      expect(() => g.stores.notes).toThrow();
      expect(g.stores.sessions).toBeDefined();
    }
  });
});

describe("passkeye", () => {
  it("użytkownik widzi tylko swoje passkeye, stare (bez właściciela) należą do właściciela", async () => {
    const base = { publicKey: "k", counter: 0, transports: [], deviceLabel: "x", createdAt: new Date(), rpId: "dailybriew.example.pl" };
    await hub.global.passkeys.add({ ...base, id: "stary" });
    await (await hub.forUser("anna")).passkeys.add({ ...base, id: "anny" });
    const owner = await hub.forUser(OWNER_ID);
    const anna = await hub.forUser("anna");
    expect((await owner.passkeys.list()).map((p) => p.id)).toEqual(["stary"]);
    expect((await anna.passkeys.list()).map((p) => p.id)).toEqual(["anny"]);
    expect(await anna.passkeys.get("stary")).toBeNull();
    expect(await owner.passkeys.get("anny")).toBeNull();
    expect((await hub.global.passkeys.get("anny"))?.uid).toBe("anna");
  });
});

describe("układ danych", () => {
  it("w starym układzie (legacy) dane ma tylko właściciel", async () => {
    const legacy = memoryHub("legacy");
    await ensureOwner(legacy.global, cfg);
    await legacy.global.users.put(user("anna", ["anna@example.com"]));
    await expect(legacy.forUser(OWNER_ID)).resolves.toBeDefined();
    await expect(legacy.forUser("anna")).rejects.toBeInstanceOf(NoUserSpaceError);
  });

  it("przełącznik meta/layout ma pierwszeństwo przed ustawieniem środowiska", async () => {
    const h = memoryHub("legacy");
    await h.global.users.put(user("anna", ["anna@example.com"]));
    await h.global.layout.set("users");
    await expect(h.forUser("anna")).resolves.toBeDefined();
  });

  it("nieznany użytkownik dostaje odmowę", async () => {
    await expect(hub.forUser("nie-ma")).rejects.toBeInstanceOf(NoUserSpaceError);
    await expect(hub.forUser("")).rejects.toBeInstanceOf(NoUserSpaceError);
  });
});

describe("resolveUid", () => {
  it("adres przypisany do użytkownika, adres z listy, adres obcy", async () => {
    expect(await resolveUid(hub.global, cfg, { uid: null, email: "Anna@Example.com" })).toBe("anna");
    expect(await resolveUid(hub.global, cfg, { uid: null, email: "owner@gmail.com" })).toBe(OWNER_ID);
    expect(await resolveUid(hub.global, cfg, { uid: null, email: "obcy@example.com" })).toBeNull();
    expect(await resolveUid(hub.global, cfg, { uid: "anna", email: "owner@gmail.com" })).toBe("anna");
  });
});

describe("publiczna strona spotkania", () => {
  it("token prowadzi do danych właściwego użytkownika", async () => {
    const token = "a".repeat(32);
    const anna = await hub.forUser("anna");
    await anna.meetings.put({ id: tokenHash(token), expireAt: new Date(Date.now() + 86_400_000) } as unknown as MeetingRecord);
    expect(await hub.global.meetingIndex.get(tokenHash(token))).toBe("anna");
    const stores = await storesForMeetingToken(hub, cfg, token);
    expect(await stores?.meetings.get(tokenHash(token))).not.toBeNull();
    expect(await (await hub.forUser(OWNER_ID)).meetings.get(tokenHash(token))).toBeNull();
  });

  it("zły format tokenu: brak dostępu", async () => {
    expect(await storesForMeetingToken(hub, cfg, "../../x")).toBeNull();
  });
});
