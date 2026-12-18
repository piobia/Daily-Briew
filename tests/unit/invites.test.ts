import { beforeEach, describe, expect, it } from "vitest";
import { confirmAction, googleExecutor } from "@/lib/commands/actions";
import { encryptToken } from "@/lib/crypto/envelope";
import { finishLogin } from "@/lib/auth/login-flow";
import { applyInviteOp, createInvites, InviteError, organizerSuggestions, type InviteDeps } from "@/lib/meeting/invites";
import { decideMeetingChange } from "@/lib/meeting/manage";
import { meetingsOverview } from "@/lib/meeting/overview";
import { publicMeeting, requestMeetingChange, tokenHash } from "@/lib/meeting/request";
import { memoryHub } from "@/lib/store/memory";
import type { AccountRecord, MeetingRecord, PendingActionRecord, Stores, UserRecord } from "@/lib/store/types";
import { addTestUser, ensureOwner, listTestUsers, OWNER_ID, resolveUid } from "@/lib/users";
import { fakeGoogle, testKms } from "../fakes";
import { testConfig } from "../helpers";

const kms = testKms();
const google = fakeGoogle();
const DAY = 86400_000;
const H = 3600_000;

type Call = { method: string; url: string; body: string | null };
let calls: Call[];
let hub: ReturnType<typeof memoryHub>;
let owner: Stores;
let anna: Stores;
let pushes: { uid: string; title: string; url: string }[];
/** Zaproszenia Google czekające na odpowiedź (lista w „Zaproszeniach”). */
let googleInvites: unknown[];

function fetcher() {
  const f = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : null;
    calls.push({ method, url, body });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (method === "POST" && /\/events\?sendUpdates=all/.test(url)) {
      const b = JSON.parse(body!);
      return json({ id: "evt1", summary: b.summary, start: b.start, end: b.end, attendees: b.attendees });
    }
    if (method === "PATCH") {
      const b = JSON.parse(body!);
      return json({ id: "evt1", summary: "x", start: b.start ?? { dateTime: new Date().toISOString() }, end: b.end ?? { dateTime: new Date().toISOString() } });
    }
    if (method === "DELETE") return new Response(null, { status: 204 });
    if (/\/events\/evt1$/.test(url)) return json({ id: "evt1", attendees: [{ email: "piotr@example.pl", organizer: true }, { email: "anna@example.com", self: true, responseStatus: "needsAction" }] });
    if (/fields=items/.test(url)) return json({ items: googleInvites });
    if (/\/events\?/.test(url)) return json({ items: [] });
    return json({}, 404);
  };
  return f as typeof fetch;
}

const account = async (id: string, email: string): Promise<AccountRecord> => {
  const now = new Date();
  return {
    id, email, googleSub: `sub-${id}`, label: id, color: "#e11d48",
    token: await encryptToken(kms, "1//refresh", id), grantedScopes: [],
    calendars: [{ id: "primary", name: "Główny", primary: true, selected: true }],
    gmailLabels: [], metadataOnly: false, status: "ok", lastBriefAt: null, createdAt: now, updatedAt: now,
  };
};

const user = (id: string, emails: string[]): UserRecord => ({ id, emails, role: "user", features: { pers: false }, createdAt: new Date() });
const data = (s: Stores) => ({ kms, google, accounts: s.accounts, fetcher: fetcher() });

function deps(now = new Date()): InviteDeps {
  return { hub, push: null, dataFor: data, now };
}

/** Zaproszenie od właściciela do Anny na jutro 10:00–11:00. */
async function invite() {
  const start = new Date(Date.now() + DAY);
  start.setUTCMinutes(0, 0, 0);
  const end = new Date(start.getTime() + H);
  const n = await createInvites({ hub, push: null, now: new Date() }, { uid: OWNER_ID, stores: owner }, {
    guests: ["Anna@Example.com", "obcy@firma.pl"], title: "Przegląd oferty", start: start.toISOString(), end: end.toISOString(), agenda: null,
    organizerEmail: "piotr@example.pl", event: { accountId: "acc-o", calendarId: "primary", eventId: "evt1" },
  });
  expect(n).toBe(1);
  const id = (await owner.invites.list())[0].id;
  return { id, start, end };
}

const me = (uid: string, stores: Stores) => ({ uid, stores });

beforeEach(async () => {
  calls = [];
  pushes = [];
  googleInvites = [];
  hub = memoryHub("users");
  const cfg = testConfig();
  await ensureOwner(hub.global, cfg);
  await hub.global.users.put(user("anna", ["anna@example.com"]));
  owner = await hub.forUser(OWNER_ID);
  anna = await hub.forUser("anna");
  await owner.accounts.put(await account("acc-o", "piotr@example.pl"));
  await anna.accounts.put(await account("acc-a", "anna@example.com"));
  void pushes;
});

describe("zaproszenia między użytkownikami", () => {
  it("gość z aplikacji dostaje zaproszenie w swoich danych; gość spoza aplikacji nie", async () => {
    const { id } = await invite();
    const mine = (await owner.invites.get(id))!;
    const theirs = (await anna.invites.get(id))!;
    expect(mine).toMatchObject({ role: "organizer", peerUid: "anna", peerEmail: "anna@example.com", status: "pending" });
    expect(theirs).toMatchObject({ role: "invitee", peerUid: OWNER_ID, peerEmail: "piotr@example.pl", status: "pending", eventId: "evt1", event: null });
  });

  it("zaproszony potwierdza: stan u obu stron, odpowiedź także w Kalendarzu Google", async () => {
    const { id } = await invite();
    await applyInviteOp(deps(), me("anna", anna), id, { op: "confirm" });
    expect((await owner.invites.get(id))!.status).toBe("confirmed");
    expect((await anna.invites.get(id))!.status).toBe("confirmed");
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(patch.url).toContain("/events/evt1?sendUpdates=all");
    expect(JSON.parse(patch.body!).attendees.find((a: { self?: boolean }) => a.self).responseStatus).toBe("accepted");
  });

  it("prośba o zmianę nie rusza kalendarza; zmienia go dopiero organizator", async () => {
    const { id, start } = await invite();
    const wanted = new Date(start.getTime() + DAY).toISOString();
    await applyInviteOp(deps(), me("anna", anna), id, { op: "request_change", start: wanted, note: "W środę mam audyt" });
    expect(calls).toEqual([]);
    const pending = (await owner.invites.get(id))!;
    expect(pending.status).toBe("change_requested");
    expect(pending.change).toMatchObject({ start: wanted, note: "W środę mam audyt" });
    expect(pending.start).toBe(start.toISOString());

    // Zaproszony nie może zatwierdzić zmiany ani przesunąć spotkania sam.
    await expect(applyInviteOp(deps(), me("anna", anna), id, { op: "approve_change" })).rejects.toThrow(InviteError);
    await expect(applyInviteOp(deps(), me("anna", anna), id, { op: "reschedule", start: wanted })).rejects.toThrow("Termin zmienia tylko organizator");

    await applyInviteOp(deps(), me(OWNER_ID, owner), id, { op: "approve_change" });
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(patch.url).toContain("/events/evt1?sendUpdates=all");
    expect(JSON.parse(patch.body!).start.dateTime).toBe(wanted);
    for (const s of [owner, anna]) expect(await s.invites.get(id)).toMatchObject({ status: "confirmed", start: wanted, change: null });
  });

  it("„Zostaw obecny termin” przywraca poprzedni stan bez zmian w kalendarzu", async () => {
    const { id, start } = await invite();
    await applyInviteOp(deps(), me("anna", anna), id, { op: "request_change", start: new Date(start.getTime() + 2 * H).toISOString() });
    await applyInviteOp(deps(), me(OWNER_ID, owner), id, { op: "keep" });
    expect(calls).toEqual([]);
    expect(await anna.invites.get(id)).toMatchObject({ status: "pending", change: null, start: start.toISOString() });
  });

  it("organizator nie odpowiada za zaproszonego, a minione terminy są odrzucane", async () => {
    const { id } = await invite();
    await expect(applyInviteOp(deps(), me(OWNER_ID, owner), id, { op: "confirm" })).rejects.toThrow("tylko osoba zaproszona");
    await expect(applyInviteOp(deps(), me("anna", anna), id, { op: "request_change", start: new Date(Date.now() - H).toISOString() })).rejects.toThrow("minął");
  });

  it("cudze zaproszenie nie istnieje dla innego użytkownika", async () => {
    const { id } = await invite();
    await hub.global.users.put(user("jan", ["jan@example.com"]));
    const jan = await hub.forUser("jan");
    await expect(applyInviteOp(deps(), me("jan", jan), id, { op: "confirm" })).rejects.toThrow("Tego zaproszenia już nie ma");
  });

  it("odwołanie usuwa wpis organizatora z powiadomieniem gości", async () => {
    const { id } = await invite();
    await applyInviteOp(deps(), me(OWNER_ID, owner), id, { op: "cancel" });
    expect(calls.find((c) => c.method === "DELETE")!.url).toContain("/events/evt1?sendUpdates=all");
    expect((await anna.invites.get(id))!.status).toBe("cancelled");
  });

  it("odmowa z wiadomością i nowy termin od organizatora wymaga ponownego potwierdzenia", async () => {
    const { id, start } = await invite();
    await applyInviteOp(deps(), me("anna", anna), id, { op: "confirm" });
    await applyInviteOp(deps(), me(OWNER_ID, owner), id, { op: "reschedule", start: new Date(start.getTime() + DAY).toISOString() });
    expect((await anna.invites.get(id))!.status).toBe("pending");
    await applyInviteOp(deps(), me("anna", anna), id, { op: "decline", note: "Nie dam rady" });
    expect(await owner.invites.get(id)).toMatchObject({ status: "declined", note: "Nie dam rady" });
  });

  it("wolne terminy organizatora dostaje tylko zaproszony", async () => {
    const { id } = await invite();
    const slots = await organizerSuggestions(deps(), me("anna", anna), id);
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.length).toBeLessThanOrEqual(12);
    expect(await organizerSuggestions(deps(), me(OWNER_ID, owner), id)).toEqual([]);
  });

  it("dodanie wpisu z gościem (potwierdzona akcja) tworzy zaproszenie", async () => {
    const now = new Date();
    const start = new Date(now.getTime() + DAY);
    const rec: PendingActionRecord = {
      id: "a1", tool: "create_event", accountId: "acc-o",
      args: { calendarId: "primary", title: "Kawa", start: start.toISOString(), end: new Date(start.getTime() + H).toISOString(), guests: "anna@example.com" },
      summary: "x", warning: null, destructive: false, confirmationsNeeded: 1, confirmationsGiven: 0, status: "pending",
      sessionHash: "S", conversationId: "", result: null, createdAt: now, expireAt: new Date(now.getTime() + H),
    };
    await owner.actions.create(rec);
    const exec = googleExecutor(owner, data(owner), null, { guestEvent: (e) => createInvites({ hub, push: null, now }, me(OWNER_ID, owner), e) });
    const r = await confirmAction(owner, exec, { id: "a1", sessionHash: "S", step: 0, now });
    expect(r.ok && r.state).toBe("done");
    const list = await anna.invites.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: "Kawa", role: "invitee", eventId: "evt1" });
  });

  it("karta Spotkania: Organizuję i Zaproszenia (z Google, bez duplikatu tego samego wpisu)", async () => {
    const { id, start } = await invite();
    googleInvites = [
      { id: "evt1", summary: "Przegląd oferty", start: { dateTime: start.toISOString() }, end: { dateTime: new Date(start.getTime() + H).toISOString() }, attendees: [{ self: true, responseStatus: "needsAction" }], organizer: { email: "piotr@example.pl" } },
      { id: "g2", summary: "Webinar", start: { dateTime: start.toISOString() }, end: { dateTime: new Date(start.getTime() + H).toISOString() }, attendees: [{ self: true, responseStatus: "needsAction" }], organizer: { email: "szkolenia@firma.pl" } },
    ];
    const a = await meetingsOverview(anna, data(anna), new Date());
    expect(a.organizing).toEqual([]);
    expect(a.invited.map((i) => [i.kind, i.id])).toEqual([["invite", id], ["google", "g2"]]);
    const o = await meetingsOverview(owner, data(owner), new Date());
    expect(o.organizing.map((i) => i.status)).toEqual(["pending"]);
  });
});

describe("prośba o zmianę z linku (osoba spoza aplikacji)", () => {
  async function bookedMeeting(): Promise<{ token: string; m: MeetingRecord }> {
    const token = "t".repeat(32);
    const s1 = new Date(Date.now() + DAY);
    const s2 = new Date(Date.now() + 2 * DAY);
    const now = new Date();
    const m: MeetingRecord = {
      id: tokenHash(token), accountId: "acc-o", inviteeEmail: "obcy@firma.pl", title: "Oferta", minutes: 60,
      offered: [{ start: s1.toISOString(), end: new Date(s1.getTime() + H).toISOString() }, { start: s2.toISOString(), end: new Date(s2.getTime() + H).toISOString() }],
      picked: [], inviteeNote: null, status: "booked", booked: { start: s1.toISOString(), end: new Date(s1.getTime() + H).toISOString() },
      bookedEvent: { calendarId: "primary", eventId: "evt1", title: "Oferta", guest: true },
      createdAt: now, updatedAt: now, expireAt: new Date(now.getTime() + 14 * DAY),
    };
    await owner.meetings.put(m);
    return { token, m };
  }

  it("tylko termin z propozycji; organizator zatwierdza i Google aktualizuje zaproszenie", async () => {
    const { token, m } = await bookedMeeting();
    expect(await requestMeetingChange(owner, { token, start: new Date(Date.now() + 5 * DAY).toISOString(), note: null, now: new Date() })).toBeNull();
    const r = await requestMeetingChange(owner, { token, start: m.offered[1].start, note: "Wolę czwartek", now: new Date() });
    expect(r?.change?.start).toBe(m.offered[1].start);
    expect((await publicMeeting(owner, token, new Date()))?.change?.start).toBe(m.offered[1].start);
    expect(calls).toEqual([]);

    const d = await decideMeetingChange(owner, data(owner), { id: m.id, op: "approve", now: new Date() });
    expect("note" in d).toBe(true);
    expect(calls.find((c) => c.method === "PATCH")!.url).toContain("/events/evt1?sendUpdates=all");
    expect(await owner.meetings.get(m.id)).toMatchObject({ booked: { start: m.offered[1].start }, change: null });
  });

  it("„Zostaw obecny termin” niczego nie zmienia w kalendarzu", async () => {
    const { token, m } = await bookedMeeting();
    await requestMeetingChange(owner, { token, start: m.offered[1].start, note: null, now: new Date() });
    await decideMeetingChange(owner, data(owner), { id: m.id, op: "keep", now: new Date() });
    expect(calls).toEqual([]);
    expect(await owner.meetings.get(m.id)).toMatchObject({ booked: m.booked, change: null });
  });
});

describe("osoby testowe", () => {
  it("tylko w wersji testowej, osobny użytkownik, logowanie przez userFor", async () => {
    const prod = testConfig();
    expect(await addTestUser(hub.global, prod, "jan@gmail.com")).toEqual({ error: "Osoby testowe są tylko w wersji testowej." });
    const test = testConfig({ APP_ENV: "test" });
    const r = await addTestUser(hub.global, test, "Jan@Gmail.com");
    expect("user" in r && r.user.role).toBe("user");
    expect((await listTestUsers(hub.global)).map((u) => u.emails[0])).toEqual(["jan@gmail.com"]);
    expect(await addTestUser(hub.global, test, "jan@gmail.com")).toEqual({ error: "Ta osoba już ma dostęp." });
    const uid = await resolveUid(hub.global, test, { uid: null, email: "jan@gmail.com" });
    expect(uid).not.toBe(OWNER_ID);
    expect(uid).toMatch(/^t_/);
  });

  it("logowanie: o dostępie spoza listy decyduje userFor (konto musi istnieć i być aktywne)", async () => {
    const store = hub.global.sessions;
    for (const env of ["production", "test"] as const) {
      const cfg = testConfig({ APP_ENV: env });
      const { createSession } = await import("@/lib/session");
      const s = await createSession(store, cfg, { stage: "pre", oauth: { state: "st", nonce: "n", verifier: "v", purpose: "login", createdAt: new Date() } });
      const g = { ...google, exchangeCode: async () => ({ idToken: "x" }), verifyIdToken: async () => ({ email: "jan@gmail.com", email_verified: true, nonce: "n" }) };
      const r = await finishLogin({ store, cfg, google: g as typeof google, userFor: async () => ({ uid: "t_jan", requirePasskey: true }) }, { hash: s.hash, session: s.record, code: "c", state: "st" });
      expect(r.kind).toBe("ok");
      const s2 = await createSession(store, cfg, { stage: "pre", oauth: { state: "st", nonce: "n", verifier: "v", purpose: "login", createdAt: new Date() } });
      const denied = await finishLogin({ store, cfg, google: g as typeof google, userFor: async () => ({ denied: "none" }) }, { hash: s2.hash, session: s2.record, code: "c", state: "st" });
      expect(denied).toEqual({ kind: "forbidden", reason: "none" });
    }
  });
});
