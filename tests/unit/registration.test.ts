import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as adminGet, POST as adminPost } from "@/app/api/admin/users/route";
import { DELETE as meDelete, GET as meGet } from "@/app/api/me/route";
import { GET as exportGet } from "@/app/api/me/export/route";
import { POST as registerPost } from "@/app/api/register/route";
import { GET as notesGet } from "@/app/api/notes/route";
import { POST as commandPost } from "@/app/api/command/route";
import { setConfigForTests, type AppConfig } from "@/lib/config";
import { setBriefDepsForTests } from "@/lib/deps";
import { DAILY_LIMITS, quotaFor, usageDay } from "@/lib/quota";
import {
  acceptRequest,
  decideLogin,
  parseVerifyToken,
  registrationConfig,
  rejectRequest,
  renewVerifyLink,
  requestId,
  requestSchema,
  setBlocked,
  submitRequest,
  type RequestInput,
} from "@/lib/registration";
import { acceptMail, senderAccount } from "@/lib/registration/mail";
import { createSession } from "@/lib/session";
import { setHubForTests } from "@/lib/store";
import { memoryHub } from "@/lib/store/memory";
import type { AccountRecord } from "@/lib/store/types";
import { turnstileCheck } from "@/lib/security/turnstile";
import { ensureOwner, OWNER_ID } from "@/lib/users";
import { apiRequest, ORIGIN, request, testConfig } from "../helpers";

let cfg: AppConfig;
let hub: ReturnType<typeof memoryHub>;

const input = (over: Partial<RequestInput> = {}): RequestInput =>
  requestSchema.parse({ firstName: "Jan", lastName: "Kowalski", email: "Jan@Gmail.com", phone: "+48 600 100 200", company: null, purpose: "Poranny brief", acceptPrivacy: true, acceptTerms: true, ...over });

async function sessionFor(uid: string, email: string) {
  const s = await createSession(hub.global.sessions, cfg, { stage: "full", email, uid });
  return { cookie: s.id, hash: s.hash, csrf: s.record.csrfToken };
}

async function openRegistration(maxUsers = 20) {
  await hub.global.registrationConfig.put({ open: true, maxUsers });
}

/** Zaakceptowany i zweryfikowany użytkownik „jan@gmail.com”. */
async function activeUser() {
  await openRegistration();
  await submitRequest(hub.global, cfg, input());
  const r = await acceptRequest(hub.global, requestId("jan@gmail.com"));
  if (!r.ok) throw new Error("accept");
  const d = await decideLogin(hub.global, r.user, "jan@gmail.com", parseVerifyToken(r.token));
  if (!d.ok) throw new Error("verify");
  return r.user.id;
}

beforeEach(async () => {
  cfg = testConfig();
  setConfigForTests(cfg);
  hub = memoryHub("users");
  setHubForTests(hub);
  setBriefDepsForTests({});
  await ensureOwner(hub.global, cfg);
});

describe("wniosek o konto", () => {
  it("domyślnie rejestracja zamknięta, 20 miejsc", async () => {
    expect(await registrationConfig(hub.global)).toEqual({ open: false, maxUsers: 20 });
    expect(await submitRequest(hub.global, cfg, input())).toEqual({ result: "closed", created: false });
    expect(await hub.global.registrations.list()).toEqual([]);
  });

  it("formularz: imię, nazwisko, adres i obie zgody są wymagane", () => {
    const base = { firstName: "Jan", lastName: "K", email: "jan@gmail.com", acceptPrivacy: true, acceptTerms: true };
    expect(requestSchema.safeParse(base).success).toBe(true);
    expect(requestSchema.safeParse({ ...base, acceptTerms: false }).success).toBe(false);
    expect(requestSchema.safeParse({ ...base, email: "to nie adres" }).success).toBe(false);
    expect(requestSchema.safeParse({ ...base, firstName: " " }).success).toBe(false);
    expect(requestSchema.safeParse({ ...base, phone: "abc" }).success).toBe(false);
  });

  it("wniosek zapisuje dane i wersje zgód; drugi z tym adresem niczego nie dodaje", async () => {
    await openRegistration();
    expect(await submitRequest(hub.global, cfg, input())).toEqual({ result: "ok", created: true });
    expect(await submitRequest(hub.global, cfg, input({ firstName: "Inny" }))).toEqual({ result: "ok", created: false });
    const [r] = await hub.global.registrations.list();
    expect(r).toMatchObject({ email: "jan@gmail.com", firstName: "Jan", phone: "+48 600 100 200", consents: { privacyVersion: "2026-12-18", termsVersion: "2026-12-18" } });
    expect(r.expireAt.getTime() - r.createdAt.getTime()).toBe(30 * 86_400_000);
  });

  it("adres właściciela albo istniejącego konta: odpowiedź „ok”, ale bez wniosku (nie zdradzamy, kto ma konto)", async () => {
    await openRegistration();
    expect(await submitRequest(hub.global, cfg, input({ email: "owner@gmail.com" }))).toEqual({ result: "ok", created: false });
    expect(await hub.global.registrations.list()).toEqual([]);
  });

  it("brak miejsc: formularz odpowiada „full”, akceptacja też się nie uda", async () => {
    await openRegistration(1);
    await submitRequest(hub.global, cfg, input());
    await submitRequest(hub.global, cfg, input({ email: "ewa@gmail.com" }));
    expect((await acceptRequest(hub.global, requestId("jan@gmail.com"))).ok).toBe(true);
    expect(await acceptRequest(hub.global, requestId("ewa@gmail.com"))).toEqual({ ok: false, error: "full" });
    expect((await submitRequest(hub.global, cfg, input({ email: "ola@gmail.com" }))).result).toBe("full");
  });

  it("odrzucenie usuwa dane wniosku", async () => {
    await openRegistration();
    await submitRequest(hub.global, cfg, input());
    expect((await rejectRequest(hub.global, requestId("jan@gmail.com")))?.email).toBe("jan@gmail.com");
    expect(await hub.global.registrations.list()).toEqual([]);
  });
});

describe("akceptacja i link weryfikacyjny", () => {
  it("akceptacja tworzy konto „invited” z profilem; w bazie tylko skrót linku", async () => {
    await openRegistration();
    await submitRequest(hub.global, cfg, input());
    const r = await acceptRequest(hub.global, requestId("jan@gmail.com"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const saved = (await hub.global.users.get(r.user.id))!;
    expect(saved).toMatchObject({ role: "user", status: "invited", emails: ["jan@gmail.com"], profile: { firstName: "Jan", lastName: "Kowalski" } });
    expect(JSON.stringify(saved)).not.toContain(r.token.split(".")[1]);
    expect(await hub.global.registrations.list()).toEqual([]);
    const mail = acceptMail(saved, `${ORIGIN}/x?t=a&b`, ORIGIN);
    expect(mail.text).toContain(`${ORIGIN}/x?t=a&b`);
    expect(mail.html).toContain(`href="${ORIGIN}/x?t=a&amp;b"`);
    expect(mail.html).toContain(`${ORIGIN}/icons/icon-192-v2.png`);
    expect(mail.html).toContain("biuro@certisec.net");
  });

  it("logowanie: bez linku, z cudzym, zużytym albo wygasłym linkiem konto zostaje zamknięte", async () => {
    await openRegistration();
    await submitRequest(hub.global, cfg, input());
    const r = await acceptRequest(hub.global, requestId("jan@gmail.com"));
    if (!r.ok) throw new Error();
    const link = parseVerifyToken(r.token)!;
    expect(await decideLogin(hub.global, r.user, "jan@gmail.com", null)).toEqual({ ok: false, reason: "invited" });
    expect(await decideLogin(hub.global, r.user, "jan@gmail.com", { ...link, tokenHash: "x" })).toEqual({ ok: false, reason: "invited" });
    const later = new Date(Date.now() + 8 * 86_400_000);
    expect(await decideLogin(hub.global, r.user, "jan@gmail.com", link, later)).toEqual({ ok: false, reason: "invited" });

    expect(await decideLogin(hub.global, r.user, "jan@gmail.com", link)).toEqual({ ok: true, uid: r.user.id });
    const active = (await hub.global.users.get(r.user.id))!;
    expect(active.status).toBe("active");
    expect(active.verify).toBeNull();
    // Link działa jeden raz: konto już aktywne, ponowne użycie niczego nie zmienia.
    expect(await decideLogin(hub.global, active, "jan@gmail.com", link)).toEqual({ ok: true, uid: r.user.id });
  });

  it("nowy link unieważnia poprzedni", async () => {
    await openRegistration();
    await submitRequest(hub.global, cfg, input());
    const r = await acceptRequest(hub.global, requestId("jan@gmail.com"));
    if (!r.ok) throw new Error();
    const renewed = (await renewVerifyLink(hub.global, r.user.id))!;
    const user = (await hub.global.users.get(r.user.id))!;
    expect(await decideLogin(hub.global, user, "jan@gmail.com", parseVerifyToken(r.token))).toEqual({ ok: false, reason: "invited" });
    expect((await decideLogin(hub.global, user, "jan@gmail.com", parseVerifyToken(renewed.token))).ok).toBe(true);
  });

  it("token z linku ma ścisły format", () => {
    expect(parseVerifyToken("u_0123456789abcdef01234567.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")).not.toBeNull();
    expect(parseVerifyToken("owner.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")).toBeNull();
    expect(parseVerifyToken("")).toBeNull();
  });
});

describe("blokada", () => {
  it("zablokowane konto: odmowa przy logowaniu i przy każdym żądaniu, odblokowanie przywraca dostęp", async () => {
    const uid = await activeUser();
    const s = await sessionFor(uid, "jan@gmail.com");
    expect((await notesGet(apiRequest("/api/notes", s))).status).toBe(200);
    await setBlocked(hub.global, uid, true);
    expect((await notesGet(apiRequest("/api/notes", s))).status).toBe(403);
    expect(await decideLogin(hub.global, await hub.global.users.get(uid), "jan@gmail.com", null)).toEqual({ ok: false, reason: "blocked" });
    await setBlocked(hub.global, uid, false);
    expect((await notesGet(apiRequest("/api/notes", s))).status).toBe(200);
  });

  it("właściciela nie da się zablokować", async () => {
    expect(await setBlocked(hub.global, OWNER_ID, true)).toBe(false);
    expect((await hub.global.users.get(OWNER_ID))?.status).toBeUndefined();
  });
});

describe("panel Użytkownicy", () => {
  it("tylko właściciel; inni dostają 404", async () => {
    const uid = await activeUser();
    const jan = await sessionFor(uid, "jan@gmail.com");
    expect((await adminGet(apiRequest("/api/admin/users", jan))).status).toBe(404);
    expect((await adminPost(apiRequest("/api/admin/users", jan, "POST", { action: "block", uid: OWNER_ID }))).status).toBe(404);
    const owner = await sessionFor(OWNER_ID, "owner@gmail.com");
    const res = await adminGet(apiRequest("/api/admin/users", owner));
    const data = await res.json();
    expect(data.seats).toEqual({ used: 1, max: 20 });
    expect(data.users[0]).toMatchObject({ email: "jan@gmail.com", name: "Jan Kowalski", status: "active", usage: { briefs: 0 } });
    // Bez danych z poczty: tylko pola profilu i liczniki.
    expect(Object.keys(data.users[0]).sort()).toEqual(["company", "createdAt", "email", "id", "lastActiveAt", "linkExpired", "name", "phone", "status", "usage"]);
  });

  it("akceptacja bez konta z uprawnieniem wysyłania: link do przekazania ręcznie", async () => {
    await openRegistration();
    await submitRequest(hub.global, cfg, input());
    const owner = await sessionFor(OWNER_ID, "owner@gmail.com");
    const res = await adminPost(apiRequest("/api/admin/users", owner, "POST", { action: "accept", id: requestId("jan@gmail.com") }));
    const r = await res.json();
    expect(r).toMatchObject({ ok: true, mail: "no-sender" });
    expect(r.link).toMatch(new RegExp(`^${ORIGIN}/rejestracja/potwierdz\\?t=u_`));
  });

  it("konfiguracja: przełącznik i liczba miejsc", async () => {
    const owner = await sessionFor(OWNER_ID, "owner@gmail.com");
    await adminPost(apiRequest("/api/admin/users", owner, "POST", { action: "config", open: true, maxUsers: 5 }));
    expect(await registrationConfig(hub.global)).toEqual({ open: true, maxUsers: 5 });
    expect((await adminPost(apiRequest("/api/admin/users", owner, "POST", { action: "config", open: true, maxUsers: 1000 }))).status).toBe(400);
  });

  it("nadawca maili: tylko konto Google z uprawnieniem wysyłania", () => {
    const acc = (scopes: string[]) => ({ status: "ok", grantedScopes: scopes }) as unknown as AccountRecord;
    expect(senderAccount([acc(["https://www.googleapis.com/auth/gmail.readonly"])])).toBeNull();
    expect(senderAccount([acc(["https://www.googleapis.com/auth/gmail.send"])])).not.toBeNull();
  });
});

describe("formularz: trasa POST /api/register", () => {
  const body = { firstName: "Jan", lastName: "Kowalski", email: "jan@gmail.com", acceptPrivacy: true, acceptTerms: true, turnstile: "tok" };
  const post = (b: unknown, origin = ORIGIN) => request("/api/register", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(b) });

  it("zły Origin: 403; zamknięta rejestracja: „closed”; otwarta: wniosek zapisany", async () => {
    expect((await registerPost(post(body, "https://evil.example"))).status).toBe(403);
    expect(await (await registerPost(post(body))).json()).toEqual({ result: "closed" });
    await openRegistration();
    expect(await (await registerPost(post(body))).json()).toEqual({ result: "ok" });
    expect((await hub.global.registrations.list()).length).toBe(1);
  });

  it("limit prób po adresie IP", async () => {
    await openRegistration();
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await registerPost(post({ ...body, email: `a${i}@gmail.com` }))).status);
    expect(codes.slice(0, 5).every((c) => c === 200)).toBe(true);
    expect(codes[6]).toBe(429);
  });

  it("Turnstile: serwer pyta Cloudflare i odrzuca, gdy ten nie potwierdzi", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] })));
    const check = turnstileCheck({ ...cfg, store: "firestore", turnstile: { siteKey: "s", secretKey: "k" } }, fetcher as unknown as typeof fetch)!;
    expect(await check("tok", "1.2.3.4")).toBe(false);
    const sent = (fetcher.mock.calls[0] as unknown as [string, { body: URLSearchParams }])[1].body;
    expect(sent.get("secret")).toBe("k");
    expect(sent.get("remoteip")).toBe("1.2.3.4");
    expect(await check("", null)).toBe(false);
    // Produkcja bez kluczy: formularz nie przyjmuje wniosków.
    expect(turnstileCheck({ ...cfg, store: "firestore", turnstile: null })).toBeNull();
    // Wersja testowa bez własnych kluczy dostaje publiczne klucze testowe Cloudflare.
    expect(testConfig({ APP_ENV: "test" }).turnstile?.siteKey).toBe("1x00000000000000000000AA");
    expect(testConfig().turnstile).toBeNull();
  });
});

describe("dzienne limity", () => {
  it("konto użytkownika: limit pytań; właściciel bez limitów", async () => {
    const q = quotaFor(hub.global, "u_x");
    for (let i = 0; i < DAILY_LIMITS.questions; i++) expect(await q.take("questions", 1)).toBe(true);
    expect(await q.take("questions", 1)).toBe(false);
    expect(await q.check("questions")).toBe(false);
    expect((await hub.global.usage.get("u_x", usageDay())).questions).toBe(DAILY_LIMITS.questions);
    const owner = quotaFor(hub.global, OWNER_ID);
    for (let i = 0; i < 60; i++) expect(await owner.take("questions", 1)).toBe(true);
  });

  it("asystent: po wyczerpaniu limitu 429 daily-limit", async () => {
    const uid = await activeUser();
    const s = await sessionFor(uid, "jan@gmail.com");
    await hub.global.usage.add(uid, usageDay(), "questions", DAILY_LIMITS.questions, new Date(Date.now() + 86_400_000));
    setBriefDepsForTests({ commandModel: async () => ({ content: [], stop_reason: "end_turn" }) as never });
    const res = await commandPost(apiRequest("/api/command", s, "POST", { text: "co dziś?" }));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "daily-limit" });
  });

  it("dzień liczony po czasie polskim", () => {
    expect(usageDay(new Date("2026-12-18T23:30:00Z"))).toBe("2026-12-19");
  });
});

describe("Moje dane", () => {
  it("eksport bez tokenów; usunięcie konta kasuje profil, dane i passkeye", async () => {
    const uid = await activeUser();
    const stores = await hub.forUser(uid);
    await stores.notes.put({ id: "n1", text: "Moja notatka", done: false, createdAt: new Date(), updatedAt: new Date() } as never);
    await hub.global.passkeys.add({ id: "pk1", uid, publicKey: "x", counter: 0, transports: [], createdAt: new Date(), label: "tel" } as never);
    const s = await sessionFor(uid, "jan@gmail.com");

    const me = await (await meGet(apiRequest("/api/me", s))).json();
    expect(me).toMatchObject({ owner: false, email: "jan@gmail.com", profile: { firstName: "Jan" }, limits: DAILY_LIMITS });

    const exp = await exportGet(apiRequest("/api/me/export", s));
    expect(exp.headers.get("content-disposition")).toContain("attachment");
    const data = await exp.json();
    expect(data.profile.firstName).toBe("Jan");
    expect(data.notes[0].text).toBe("Moja notatka");
    expect(JSON.stringify(data)).not.toMatch(/tokenHash|ciphertext|wrappedDek/);

    expect((await meDelete(apiRequest("/api/me", s, "DELETE", { confirm: "nie" }))).status).toBe(400);
    const del = await meDelete(apiRequest("/api/me", s, "DELETE", { confirm: "USUŃ" }));
    expect(del.status).toBe(200);
    expect(await hub.global.users.get(uid)).toBeNull();
    expect(await hub.global.passkeys.listFor(uid, false)).toEqual([]);
    expect(hub.spaces.has(uid)).toBe(false);
    // Stara sesja (z innego urządzenia) nie daje już dostępu.
    const other = await sessionFor(uid, "jan@gmail.com");
    expect((await notesGet(apiRequest("/api/notes", other))).status).toBe(403);
  });

  it("właściciel nie może usunąć swojego konta tą drogą", async () => {
    const owner = await sessionFor(OWNER_ID, "owner@gmail.com");
    expect((await meDelete(apiRequest("/api/me", owner, "DELETE", { confirm: "USUŃ" }))).status).toBe(403);
    expect(await hub.global.users.get(OWNER_ID)).not.toBeNull();
  });
});

describe("mail o koncie: tekst + HTML w jednej wiadomości", () => {
  it("multipart/alternative, bez załącznika", async () => {
    const { alternativeMime } = await import("@/lib/meeting/send-mail");
    const raw = alternativeMime({ to: "jan@gmail.com", subject: "Konto zaakceptowane", text: "Dzień dobry", html: "<p>Dzień dobry</p>" }, "B");
    expect(raw).toContain('Content-Type: multipart/alternative; boundary="B"');
    expect(raw).toContain("Content-Type: text/plain; charset=UTF-8");
    expect(raw).toContain("Content-Type: text/html; charset=UTF-8");
    expect(raw).not.toContain("attachment");
    expect(raw.trimEnd().endsWith("--B--")).toBe(true);
  });
});
