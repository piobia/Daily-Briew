import { beforeEach, describe, expect, it } from "vitest";
import { confirmAction, googleExecutor } from "@/lib/commands/actions";
import { encryptToken } from "@/lib/crypto/envelope";
import { answerMeeting, createMeetingRequest, proposeBooking, publicMeeting, slotStarts, tokenHash } from "@/lib/meeting/request";
import { plainMime } from "@/lib/meeting/send-mail";
import { memoryStores } from "@/lib/store/memory";
import type { AccountRecord, Stores } from "@/lib/store/types";
import { zonedDate, zonedTime } from "@/lib/time";
import { fakeGoogle, testKms } from "../fakes";

const kms = testKms();
const google = fakeGoogle();
const S = "session-hash";
const ORIGIN = "https://app.example";

function inDays(n: number, h: number, min = 0): Date {
  const { y, m, d } = zonedDate(new Date());
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return zonedTime(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), h, min);
}
const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }).format(d);

type Call = { method: string; url: string; body: string | null };
let stores: Stores;
let calls: Call[];
let sendStatus: number;

function fetcher() {
  // Zajęte: jutro 10:00–11:00. Tytuł nie może trafić do drugiej osoby.
  const ev = { id: "ev1", summary: "Tajne spotkanie zarządu", start: { dateTime: inDays(1, 10).toISOString() }, end: { dateTime: inDays(1, 11).toISOString() } };
  const f = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, body: typeof init?.body === "string" ? init.body : null });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (/\/messages\/send/.test(url)) return json(sendStatus === 200 ? { id: "sent1" } : { error: { code: sendStatus } }, sendStatus);
    if (/\/events\?sendUpdates=(none|all)/.test(url) && method === "POST") return json({ id: "new1", summary: "x", start: ev.start, end: ev.end });
    if (/\/events\?/.test(url)) return json({ items: [ev] });
    return json({}, 404);
  };
  return f as typeof fetch;
}

const deps = () => ({ stores, data: { kms, google, accounts: stores.accounts, fetcher: fetcher() } });
const range = { from: ymd(inDays(1, 12)), to: ymd(inDays(1, 12)), dayStart: "09:00", dayEnd: "13:00" };

async function request(email = "Anna@Firma.pl") {
  const r = await createMeetingRequest(deps(), { email, title: "Oferta", minutes: 60, ...range, sessionHash: S, conversationId: "", now: new Date(), appOrigin: ORIGIN });
  if ("error" in r) throw new Error(r.error);
  const action = (await stores.actions.get(r.actionId))!;
  const token = String(action.args.body).match(/\/spotkanie\/([A-Za-z0-9_-]+)/)![1];
  return { ...r, action, token };
}

const confirm = (id: string) => confirmAction(stores, googleExecutor(stores, deps().data), { sessionHash: S, id, step: 0, now: new Date() });

beforeEach(async () => {
  stores = memoryStores();
  calls = [];
  sendStatus = 200;
  const now = new Date(2026, 0, 1);
  const rec: AccountRecord = {
    id: "acc1", email: "piotr@example.pl", googleSub: "sub-acc1", label: "Prywatne", color: "#e11d48",
    token: await encryptToken(kms, "1//refresh", "acc1"), grantedScopes: ["https://www.googleapis.com/auth/gmail.send"],
    calendars: [{ id: "primary", name: "Prywatne", primary: true, selected: true }],
    gmailLabels: [], metadataOnly: false, status: "ok", lastBriefAt: null, createdAt: now, updatedAt: now,
  };
  await stores.accounts.put(rec);
});

describe("slotStarts", () => {
  it("początki co 30 minut, całe spotkanie mieści się w oknie", () => {
    const s = slotStarts([{ start: new Date("2026-12-11T08:10:00Z"), end: new Date("2026-12-11T10:00:00Z") }], 60);
    expect(s.map((x) => x.start)).toEqual(["2026-12-11T08:30:00.000Z", "2026-12-11T09:00:00.000Z"]);
    expect(s[1].end).toBe("2026-12-11T10:00:00.000Z");
  });
  it("limit liczby propozycji", () => {
    expect(slotStarts([{ start: new Date("2026-12-11T00:00:00Z"), end: new Date("2026-12-12T00:00:00Z") }], 30, 5)).toHaveLength(5);
  });
});

describe("prośba o termin", () => {
  it("tworzy tylko propozycję: nic nie wychodzi bez potwierdzenia", async () => {
    const { action, meetingId, token } = await request();
    expect(action.tool).toBe("send_meeting_request");
    expect(action.args.to).toBe("anna@firma.pl");
    expect(action.summary).toContain("anna@firma.pl");
    expect(calls.some((c) => /\/messages\/send/.test(c.url))).toBe(false);
    const m = (await stores.meetings.get(meetingId))!;
    expect(m.status).toBe("draft");
    expect(meetingId).toBe(tokenHash(token));
    // Zajęte 10–11 nie jest proponowane; w treści maila nie ma tytułu mojego wydarzenia.
    expect(m.offered.map((s) => new Date(s.start).getTime())).toEqual([inDays(1, 9), inDays(1, 11), inDays(1, 11, 30), inDays(1, 12)].map((d) => d.getTime()));
    expect(String(action.args.body)).not.toContain("Tajne");
    // Szkicu nie widać pod linkiem, dopóki mail nie wyszedł.
    expect(await publicMeeting(stores, token, new Date())).toBeNull();
  });

  it("zły adres: komunikat, bez zapisu", async () => {
    const r = await createMeetingRequest(deps(), { email: "anna", title: "x", minutes: 60, ...range, sessionHash: S, conversationId: "", now: new Date(), appOrigin: ORIGIN });
    expect(r).toEqual({ error: expect.stringContaining("adres") });
    expect(await stores.meetings.list()).toEqual([]);
  });

  it("po potwierdzeniu wysyła jeden mail na podany adres", async () => {
    const { action, meetingId, token } = await request();
    expect(await confirm(action.id)).toMatchObject({ state: "done" });
    const sent = calls.filter((c) => /\/messages\/send/.test(c.url));
    expect(sent).toHaveLength(1);
    const mime = Buffer.from(JSON.parse(sent[0].body!).raw, "base64url").toString("utf8");
    expect(mime).toContain("To: anna@firma.pl");
    expect((await stores.meetings.get(meetingId))!.status).toBe("sent");
    // Druga osoba widzi tylko wolne godziny i nazwę spotkania.
    const view = (await publicMeeting(stores, token, new Date()))!;
    expect(view).toMatchObject({ title: "Oferta", minutes: 60, status: "sent" });
    expect(JSON.stringify(view)).not.toContain("Tajne");
    // Drugie potwierdzenie tej samej akcji niczego nie wysyła.
    await confirm(action.id);
    expect(calls.filter((c) => /\/messages\/send/.test(c.url))).toHaveLength(1);
  });

  it("brak uprawnienia gmail.send: czytelna prośba o ponowne podłączenie", async () => {
    sendStatus = 403;
    const { action, meetingId } = await request();
    const r = await confirm(action.id);
    expect(r).toMatchObject({ state: "failed", action: { result: expect.stringContaining("Podłącz ponownie") } });
    expect((await stores.meetings.get(meetingId))!.status).toBe("draft");
  });
});

describe("odpowiedź i umówienie", () => {
  async function sent() {
    const r = await request();
    await confirm(r.action.id);
    calls = [];
    return r;
  }

  it("przyjmuje tylko proponowane terminy", async () => {
    const { token, meetingId } = await sent();
    const m = (await stores.meetings.get(meetingId))!;
    expect(await answerMeeting(stores, { token, picked: [inDays(1, 10).toISOString()], note: null, now: new Date() })).toBeNull();
    expect(await answerMeeting(stores, { token: "x".repeat(32), picked: [m.offered[0].start], note: null, now: new Date() })).toBeNull();
    const ok = await answerMeeting(stores, { token, picked: [m.offered[1].start, "2020-01-01T00:00:00.000Z"], note: "  Wolę rano  ", now: new Date() });
    expect(ok).toMatchObject({ status: "answered", inviteeNote: "Wolę rano" });
    expect(ok!.picked).toEqual([m.offered[1]]);
  });

  it("wygasły link nie działa", async () => {
    const { token, meetingId } = await sent();
    const m = (await stores.meetings.get(meetingId))!;
    const later = new Date(Date.now() + 15 * 86400_000);
    expect(await publicMeeting(stores, token, later)).toBeNull();
    expect(await answerMeeting(stores, { token, picked: [m.offered[0].start], note: null, now: later })).toBeNull();
  });

  it("wybór terminu: wpis w kalendarzu i potwierdzenie dopiero po „Potwierdź”", async () => {
    const { token, meetingId } = await sent();
    const m = (await stores.meetings.get(meetingId))!;
    await answerMeeting(stores, { token, picked: [m.offered[0].start], note: null, now: new Date() });
    expect(await proposeBooking(stores, { meetingId, start: m.offered[2].start, sessionHash: S, now: new Date() })).toEqual({ error: expect.any(String) });
    const b = await proposeBooking(stores, { meetingId, start: m.offered[0].start, sessionHash: S, now: new Date() });
    if ("error" in b) throw new Error(b.error);
    expect(calls).toEqual([]);
    expect(await confirm(b.actionId)).toMatchObject({ state: "done" });
    // Wyjątek tylko dla Spotkania: druga osoba jako gość dostaje zaproszenie Google.
    const ev = calls.find((c) => /\/events\?sendUpdates=all/.test(c.url))!;
    expect(JSON.parse(ev.body!).summary).toContain("Oferta");
    expect(JSON.parse(ev.body!).attendees).toEqual([{ email: "anna@firma.pl" }]);
    expect(calls.filter((c) => /\/messages\/send/.test(c.url))).toHaveLength(1);
    expect((await stores.meetings.get(meetingId))!).toMatchObject({ status: "booked", booked: m.offered[0] });
    expect(await answerMeeting(stores, { token, picked: [m.offered[0].start], note: null, now: new Date() })).toBeNull();
  });

  it("nieudana wysyłka potwierdzenia nie cofa wpisu", async () => {
    const { token, meetingId } = await sent();
    const m = (await stores.meetings.get(meetingId))!;
    await answerMeeting(stores, { token, picked: [m.offered[0].start], note: null, now: new Date() });
    const b = await proposeBooking(stores, { meetingId, start: m.offered[0].start, sessionHash: S, now: new Date() });
    if ("error" in b) throw new Error(b.error);
    sendStatus = 500;
    const r = await confirm(b.actionId);
    expect(r).toMatchObject({ state: "done", action: { result: expect.stringContaining("nie udało się wysłać") } });
    expect((await stores.meetings.get(meetingId))!.status).toBe("booked");
  });
});

describe("MIME", () => {
  it("polskie znaki w temacie i brak wstrzyknięcia nagłówków", () => {
    const mime = plainMime({ to: "a@b.pl\r\nBcc: x@y.pl", subject: "Prośba\nBcc: z@z.pl", body: "Treść" });
    expect(mime.split("\r\n").filter((l) => /^Bcc:/i.test(l))).toEqual([]);
    expect(mime).toMatch(/Subject: =\?UTF-8\?B\?/);
  });
});
