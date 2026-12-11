import { beforeEach, describe, expect, it } from "vitest";
import { confirmAction, googleExecutor } from "@/lib/commands/actions";
import { buildAliases, emptyRefs } from "@/lib/commands/context";
import { runTool, type ToolContext } from "@/lib/commands/tools";
import { encryptToken } from "@/lib/crypto/envelope";
import { findMeetings, mailDraft, meetingGroup, proposeCancel, proposeRemind, proposeReschedule, runMeetingReminders, withLink } from "@/lib/meeting/manage";
import { answerMeeting, createMeetingRequest, proposeBooking, publicMeeting, spreadSlots, tokenHash } from "@/lib/meeting/request";
import { memoryStores } from "@/lib/store/memory";
import type { AccountRecord, MeetingRecord, Stores } from "@/lib/store/types";
import { zonedDate, zonedTime } from "@/lib/time";
import { fakeGoogle, testKms } from "../fakes";
import { useTestEnv } from "../helpers";

const kms = testKms();
const google = fakeGoogle();
const S = "session-hash";
const ORIGIN = "https://app.example";
const DAY = 86400_000;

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
/** Dodatkowe wydarzenia w kalendarzu (np. wpis starego spotkania bez zapisanego id). */
let extra: { id: string; summary: string; start: { dateTime: string }; end: { dateTime: string } }[];
let nextId: number;

function fetcher() {
  const busy = { id: "ev1", summary: "Zajęte", start: { dateTime: inDays(1, 10).toISOString() }, end: { dateTime: inDays(1, 11).toISOString() } };
  const f = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : null;
    calls.push({ method, url, body });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (/\/messages\/send/.test(url)) return json(sendStatus === 200 ? { id: "sent1" } : { error: { code: sendStatus } }, sendStatus);
    if (/\/events\?sendUpdates=(none|all)/.test(url) && method === "POST") {
      const b = JSON.parse(body!);
      return json({ id: `new${nextId++}`, summary: b.summary, start: b.start, end: b.end });
    }
    if (/\/events\/[^/?]+\?sendUpdates=(none|all)/.test(url) && method === "DELETE") return new Response(null, { status: 204 });
    if (/\/events\?/.test(url)) return json({ items: [busy, ...extra] });
    return json({}, 404);
  };
  return f as typeof fetch;
}

const deps = () => ({ stores, data: { kms, google, accounts: stores.accounts, fetcher: fetcher() } });
const range = { from: ymd(inDays(1, 12)), to: ymd(inDays(1, 12)), dayStart: "09:00", dayEnd: "13:00" };
const confirm = (id: string, step = 0) => confirmAction(stores, googleExecutor(stores, deps().data), { sessionHash: S, id, step, now: new Date() });
const base = () => ({ sessionHash: S, conversationId: "", now: new Date() });
const sends = () => calls.filter((c) => /\/messages\/send/.test(c.url));
const mimeOf = (c: Call) => Buffer.from(JSON.parse(c.body!).raw, "base64url").toString("utf8");
const bodyOf = (c: Call) => Buffer.from(mimeOf(c).split("\r\n\r\n")[1].replace(/\r\n/g, ""), "base64").toString("utf8");

/** Wysłana prośba (status „sent”) z tokenem. */
async function sent(email = "anna.nowak@firma.pl") {
  const r = await createMeetingRequest(deps(), { email, title: "Oferta", minutes: 60, ...range, sessionHash: S, conversationId: "", now: new Date(), appOrigin: ORIGIN });
  if ("error" in r) throw new Error(r.error);
  const action = (await stores.actions.get(r.actionId))!;
  const token = String(action.args.body).match(/\/spotkanie\/([A-Za-z0-9_-]+)/)![1];
  await confirm(r.actionId);
  calls = [];
  return { meetingId: r.meetingId, token };
}

/** Umówione spotkanie (wpis w kalendarzu ma zapisane id). */
async function booked(email?: string) {
  const s = await sent(email);
  const m = (await stores.meetings.get(s.meetingId))!;
  await answerMeeting(stores, { token: s.token, picked: [m.offered[0].start], note: null, now: new Date() });
  const b = await proposeBooking(stores, { meetingId: s.meetingId, start: m.offered[0].start, sessionHash: S, now: new Date() });
  if ("error" in b) throw new Error(b.error);
  await confirm(b.actionId);
  calls = [];
  return s;
}

beforeEach(async () => {
  stores = memoryStores();
  calls = [];
  sendStatus = 200;
  extra = [];
  nextId = 1;
  const now = new Date(2026, 0, 1);
  const rec: AccountRecord = {
    id: "acc1", email: "piotr@example.pl", googleSub: "sub-acc1", label: "Prywatne", color: "#e11d48",
    token: await encryptToken(kms, "1//refresh", "acc1"), grantedScopes: ["https://www.googleapis.com/auth/gmail.send"],
    calendars: [{ id: "primary", name: "Prywatne", primary: true, selected: true }],
    gmailLabels: [], metadataOnly: false, status: "ok", lastBriefAt: null, createdAt: now, updatedAt: now,
  };
  await stores.accounts.put(rec);
});

describe("grupy i wyszukiwanie", () => {
  const now = new Date("2026-12-11T10:00:00Z");
  const rec = (p: Partial<MeetingRecord>): MeetingRecord => ({
    id: "x", accountId: "acc1", inviteeEmail: "anna.nowak@firma.pl", title: "Oferta", minutes: 60, offered: [], picked: [], inviteeNote: null,
    status: "sent", booked: null, createdAt: now, updatedAt: now, expireAt: new Date(now.getTime() + DAY), ...p,
  });
  it("czeka / do wybrania / umówione / minione", () => {
    expect(meetingGroup(rec({}), now)).toBe("czeka");
    expect(meetingGroup(rec({ status: "answered" }), now)).toBe("wybierz");
    expect(meetingGroup(rec({ status: "booked", booked: { start: "2026-12-12T10:00:00Z", end: "2026-12-12T11:00:00Z" } }), now)).toBe("umowione");
    expect(meetingGroup(rec({ status: "booked", booked: { start: "2026-12-10T10:00:00Z", end: "2026-12-10T11:00:00Z" } }), now)).toBe("minione");
    expect(meetingGroup(rec({ status: "cancelled" }), now)).toBe("minione");
    expect(meetingGroup(rec({ expireAt: now }), now)).toBe("minione");
  });
  it("szuka po imieniu w odmianie, adresie i temacie; pomija minione", () => {
    const list = [rec({ id: "a" }), rec({ id: "j", inviteeEmail: "jan.kowalski@firma.pl", title: "Przegląd" }), rec({ id: "old", inviteeEmail: "anna@stara.pl", status: "cancelled" })];
    expect(findMeetings(list, "Anną", now).map((m) => m.id)).toEqual(["a"]);
    expect(findMeetings(list, "Janem", now).map((m) => m.id)).toEqual(["j"]);
    expect(findMeetings(list, "jan.kowalski@firma.pl", now).map((m) => m.id)).toEqual(["j"]);
    expect(findMeetings(list, "przegląd", now).map((m) => m.id)).toEqual(["j"]);
    expect(findMeetings(list, "Zenon", now)).toEqual([]);
  });
});

describe("odwołanie prośby", () => {
  it("z mailem: tylko propozycja, po potwierdzeniu link nie działa i idzie jeden mail", async () => {
    const { meetingId, token } = await sent();
    const p = await proposeCancel(stores, { ...base(), meetingId, notify: true, body: "Sorry, nieaktualne.\nPiotr" });
    if ("error" in p) throw new Error(p.error);
    expect(sends()).toEqual([]);
    expect((await stores.meetings.get(meetingId))!.status).toBe("sent");
    expect(await confirm(p.actionId)).toMatchObject({ state: "done" });
    expect(sends()).toHaveLength(1);
    expect(mimeOf(sends()[0])).toContain("To: anna.nowak@firma.pl");
    expect(bodyOf(sends()[0])).toContain("Sorry, nieaktualne.");
    expect((await stores.meetings.get(meetingId))!.status).toBe("cancelled");
    expect(await publicMeeting(stores, token, new Date())).toBeNull();
  });
  it("bez maila: link przestaje działać, nic nie wychodzi", async () => {
    const { meetingId, token } = await sent();
    const p = await proposeCancel(stores, { ...base(), meetingId, notify: false });
    if ("error" in p) throw new Error(p.error);
    expect(await confirm(p.actionId)).toMatchObject({ state: "done", action: { result: expect.stringContaining("Nikt nie dostał") } });
    expect(sends()).toEqual([]);
    expect(await publicMeeting(stores, token, new Date())).toBeNull();
  });
  it("prośbę z odpowiedzią też można odwołać", async () => {
    const { meetingId, token } = await sent();
    const m = (await stores.meetings.get(meetingId))!;
    await answerMeeting(stores, { token, picked: [m.offered[0].start], note: null, now: new Date() });
    const p = await proposeCancel(stores, { ...base(), meetingId, notify: false });
    if ("error" in p) throw new Error(p.error);
    await confirm(p.actionId);
    expect((await stores.meetings.get(meetingId))!.status).toBe("cancelled");
  });
});

describe("odwołanie umówionego spotkania", () => {
  it("dwa potwierdzenia, usuwa zapisany wpis i wysyła przeprosiny", async () => {
    const { meetingId } = await booked();
    const m = (await stores.meetings.get(meetingId))!;
    expect(m.bookedEvent).toMatchObject({ calendarId: "primary", eventId: "new1" });
    const p = await proposeCancel(stores, { ...base(), meetingId, notify: true });
    if ("error" in p) throw new Error(p.error);
    expect(await confirm(p.actionId)).toMatchObject({ state: "needs-second", question: "Na pewno odwołać?" });
    expect(calls).toEqual([]);
    expect(await confirm(p.actionId, 1)).toMatchObject({ state: "done" });
    expect(calls.some((c) => c.method === "DELETE" && /\/events\/new1\?sendUpdates=all/.test(c.url))).toBe(true);
    expect(sends()).toHaveLength(1);
    expect(bodyOf(sends()[0])).toContain("muszę odwołać");
    expect((await stores.meetings.get(meetingId))!.status).toBe("cancelled");
  });
  it("starszy rekord bez id wpisu: szuka po czasie i tytule", async () => {
    const { meetingId } = await booked();
    const m = (await stores.meetings.get(meetingId))!;
    await stores.meetings.update(meetingId, { bookedEvent: undefined });
    extra = [{ id: "old77", summary: `${m.title} (${m.inviteeEmail})`, start: { dateTime: m.booked!.start }, end: { dateTime: m.booked!.end } }];
    const p = await proposeCancel(stores, { ...base(), meetingId, notify: false });
    if ("error" in p) throw new Error(p.error);
    await confirm(p.actionId);
    await confirm(p.actionId, 1);
    expect(calls.some((c) => c.method === "DELETE" && /\/events\/old77\?/.test(c.url))).toBe(true);
    expect(calls.some((c) => c.method === "DELETE" && /\/events\/ev1\?/.test(c.url))).toBe(false);
    expect(sends()).toEqual([]);
  });
});

describe("przypomnienie", () => {
  it("powiadomienie po 2 dniach bez odpowiedzi: raz, bez adresu i tematu", async () => {
    const { meetingId } = await sent();
    await stores.push.put({ id: "d1", endpoint: "https://push.example/1", keys: { p256dh: "k", auth: "a" }, deviceLabel: "tel", createdAt: new Date(), lastOkAt: null });
    const payloads: string[] = [];
    const push = async (_s: unknown, p: string) => void payloads.push(p);
    expect(await runMeetingReminders({ stores, push, now: new Date(Date.now() + DAY) })).toBe(0);
    expect(await runMeetingReminders({ stores, push, now: new Date(Date.now() + 2 * DAY + 60_000) })).toBe(1);
    expect(await runMeetingReminders({ stores, push, now: new Date(Date.now() + 3 * DAY) })).toBe(0);
    expect(payloads).toHaveLength(1);
    const p = JSON.parse(payloads[0]);
    expect(p.url).toBe(`/?widok=spotkanie&przypomnij=${meetingId}`);
    expect(p.buttons).toEqual([{ action: "remind", title: "Przypomnij" }]);
    expect(payloads[0]).not.toContain("anna");
    expect(payloads[0]).not.toContain("Oferta");
  });
  it("mail z nowym linkiem: stary przestaje działać, nowy działa", async () => {
    const { meetingId, token } = await sent();
    const p = await proposeRemind(stores, { ...base(), meetingId, appOrigin: ORIGIN });
    if ("error" in p) throw new Error(p.error);
    expect(sends()).toEqual([]);
    expect(await confirm(p.actionId)).toMatchObject({ state: "done" });
    const body = bodyOf(sends()[0]);
    const fresh = body.match(/\/spotkanie\/([A-Za-z0-9_-]+)/)![1];
    expect(fresh).not.toBe(token);
    expect(body).not.toContain("[link]");
    expect(await publicMeeting(stores, token, new Date())).toBeNull();
    expect(await publicMeeting(stores, fresh, new Date())).toMatchObject({ status: "sent", title: "Oferta" });
    expect((await stores.meetings.get(tokenHash(fresh)))!.remindedAt).toBeInstanceOf(Date);
    expect(await stores.meetings.get(meetingId)).toBeNull();
  });
  it("nieudana wysyłka zostawia stary link", async () => {
    const { meetingId, token } = await sent();
    sendStatus = 500;
    const p = await proposeRemind(stores, { ...base(), meetingId, appOrigin: ORIGIN });
    if ("error" in p) throw new Error(p.error);
    expect(await confirm(p.actionId)).toMatchObject({ state: "failed" });
    expect(await publicMeeting(stores, token, new Date())).toMatchObject({ status: "sent" });
    expect(await stores.meetings.list()).toHaveLength(1);
  });
  it("link wstawiany w miejsce znacznika albo na końcu", () => {
    expect(withLink("a\n[link]\nb", "L")).toBe("a\nL\nb");
    expect(withLink("a", "L")).toBe("a\n\nL");
    expect(mailDraft("przypomnienie", { title: "X", minutes: 30, booked: null }, "p@x.pl").body).toContain("[link]");
  });
});

describe("przełożenie", () => {
  it("nowa prośba do tej samej osoby; stary wpis znika dopiero po wyborze nowego terminu", async () => {
    const { meetingId } = await booked();
    const r = await proposeReschedule(deps(), { ...base(), meetingId, appOrigin: ORIGIN, days: 3 });
    if ("error" in r) throw new Error(r.error);
    const action = (await stores.actions.get(r.actionId))!;
    expect(action.tool).toBe("send_meeting_request");
    expect(action.args.to).toBe("anna.nowak@firma.pl");
    expect(String(action.args.subject)).toContain("nowy termin");
    expect(sends()).toEqual([]);
    // Druga prośba o nowy termin dla tego samego spotkania: komunikat.
    await confirm(r.actionId);
    expect(await proposeReschedule(deps(), { ...base(), meetingId, appOrigin: ORIGIN })).toEqual({ error: expect.stringContaining("już poszła") });
    const token = bodyOf(sends()[0]).match(/\/spotkanie\/([A-Za-z0-9_-]+)/)![1];
    const nm = (await stores.meetings.get(r.meetingId))!;
    expect(nm.rescheduleOf).toBe(meetingId);
    expect((await stores.meetings.get(meetingId))!.status).toBe("booked");
    calls = [];
    await answerMeeting(stores, { token, picked: [nm.offered[1].start], note: null, now: new Date() });
    const b = await proposeBooking(stores, { meetingId: r.meetingId, start: nm.offered[1].start, sessionHash: S, now: new Date() });
    if ("error" in b) throw new Error(b.error);
    expect((await stores.actions.get(b.actionId))!.summary).toContain("Stary wpis");
    expect(await confirm(b.actionId)).toMatchObject({ state: "done", action: { result: expect.stringContaining("Stary termin usunięto") } });
    expect(calls.some((c) => c.method === "DELETE" && /\/events\/new1\?/.test(c.url))).toBe(true);
    expect((await stores.meetings.get(meetingId))!.status).toBe("cancelled");
    expect((await stores.meetings.get(r.meetingId))!.status).toBe("booked");
  });
  it("tylko umówione, przyszłe spotkania", async () => {
    const { meetingId } = await sent();
    expect(await proposeReschedule(deps(), { ...base(), meetingId, appOrigin: ORIGIN })).toEqual({ error: expect.any(String) });
  });
});

describe("głos", () => {
  beforeEach(() => void useTestEnv());
  const ctx = async (): Promise<ToolContext> => ({
    stores, data: deps().data, settings: await stores.settings.get(), aliases: buildAliases(await stores.accounts.list()), refs: emptyRefs(),
    now: new Date(), sessionHash: S, conversationId: "c1", proposed: [],
  });
  it("„odwołaj spotkanie z Anną”: propozycja z dwoma potwierdzeniami, nic nie wychodzi", async () => {
    const { meetingId } = await booked();
    const c = await ctx();
    const list = await runTool(c, "list_meetings", {});
    expect(list.content).toContain("anna.nowak@firma.pl");
    expect(list.content).toContain("umówione na");
    const out = await runTool(c, "cancel_meeting", { who: "Anną" });
    expect(out.isError).toBeFalsy();
    expect(c.proposed).toHaveLength(1);
    const a = (await stores.actions.get(c.proposed[0]))!;
    expect(a).toMatchObject({ tool: "cancel_meeting", confirmationsNeeded: 2, args: { meetingId, notify: "1" } });
    expect(calls).toEqual([]);
  });
  it("„przełóż spotkanie z Janem”: prośba o nowy termin czeka na potwierdzenie", async () => {
    await booked("jan@firma.pl");
    const c = await ctx();
    const out = await runTool(c, "reschedule_meeting", { who: "Janem" });
    expect(out.isError).toBeFalsy();
    expect((await stores.actions.get(c.proposed[0]))!).toMatchObject({ tool: "send_meeting_request", args: { to: "jan@firma.pl" } });
    expect(sends()).toEqual([]);
  });
  it("nie ma kogo: komunikat bez akcji", async () => {
    const c = await ctx();
    const out = await runTool(c, "cancel_meeting", { who: "Zenon" });
    expect(out.isError).toBe(true);
    expect(c.proposed).toEqual([]);
  });
});

describe("okres i wybrane dni", () => {
  const create = (p: { from: string; to: string; onlyDays?: string[] }) =>
    createMeetingRequest(deps(), { email: "anna@firma.pl", title: "Oferta", minutes: 60, dayStart: "09:00", dayEnd: "17:00", ...p, sessionHash: S, conversationId: "", now: new Date(), appOrigin: ORIGIN });
  const dayOf = (iso: string) => ymd(new Date(iso));

  it("tylko wybrane dni z okresu", async () => {
    const d2 = ymd(inDays(2, 12));
    const d4 = ymd(inDays(4, 12));
    const r = await create({ from: ymd(inDays(1, 12)), to: ymd(inDays(6, 12)), onlyDays: [d2, d4] });
    if ("error" in r) throw new Error(r.error);
    const m = (await stores.meetings.get(r.meetingId))!;
    expect([...new Set(m.offered.map((s) => dayOf(s.start)))]).toEqual([d2, d4]);
  });
  it("dni spoza okresu: komunikat", async () => {
    expect(await create({ from: ymd(inDays(1, 12)), to: ymd(inDays(3, 12)), onlyDays: [ymd(inDays(9, 12))] })).toEqual({ error: expect.stringContaining("poza okresem") });
  });
  it("30 dni: propozycje na wszystkie dni, link ważny do końca okresu", async () => {
    const r = await create({ from: ymd(inDays(1, 12)), to: ymd(inDays(30, 12)) });
    if ("error" in r) throw new Error(r.error);
    const m = (await stores.meetings.get(r.meetingId))!;
    expect(m.offered.length).toBeLessThanOrEqual(1000);
    // Cały dzień 9–17 przy 60 min: 15 początków co pół godziny, nie tylko poranek.
    expect(m.offered.filter((s) => dayOf(s.start) === ymd(inDays(3, 12))).length).toBe(15);
    expect(new Set(m.offered.map((s) => dayOf(s.start))).size).toBe(30);
    expect(m.expireAt.getTime()).toBeGreaterThan(inDays(30, 12).getTime());
    const body = String((await stores.actions.get(r.actionId))!.args.body);
    expect(body).not.toContain("14 dni");
  });
  it("dłuższy okres (pół roku): propozycje także w dalszych miesiącach, link do końca okresu", async () => {
    const r = await create({ from: ymd(inDays(1, 12)), to: ymd(inDays(180, 12)) });
    if ("error" in r) throw new Error(r.error);
    const m = (await stores.meetings.get(r.meetingId))!;
    expect(m.offered.length).toBeLessThanOrEqual(1000);
    expect(new Set(m.offered.map((s) => dayOf(s.start))).size).toBe(180);
    expect(m.expireAt.getTime()).toBeGreaterThan(inDays(180, 12).getTime());
  });
  it("więcej niż rok: komunikat", async () => {
    expect(await create({ from: ymd(inDays(1, 12)), to: ymd(inDays(400, 12)) })).toEqual({ error: expect.stringContaining("366 dni") });
  });
  it("spreadSlots: po równo na dzień, potem po kolei", () => {
    const at = (d: number, h: number) => ({ start: `2026-12-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:00:00.000Z`, end: "x" });
    const all = [at(14, 8), at(14, 9), at(14, 10), at(15, 8), at(15, 9), at(16, 8)];
    expect(spreadSlots(all, 4).map((s) => s.start)).toEqual([at(14, 8), at(14, 9), at(15, 8), at(16, 8)].map((s) => s.start));
    expect(spreadSlots(all, 10)).toBe(all);
  });
});

describe("agenda, plik i stopka", () => {
  it("opis i plik: mail z załącznikiem, agenda na stronie i w opisie wpisu", async () => {
    const { MemoryAudioStorage } = await import("@/lib/audio/storage");
    const { storeAgendaFile } = await import("@/lib/meeting/agenda");
    const files = new MemoryAudioStorage();
    const f = await storeAgendaFile(files, "Agenda spotkania.pdf", Buffer.from("%PDF-1.4 test"));
    if ("error" in f) throw new Error(f.error);
    const r = await createMeetingRequest(deps(), { email: "anna@firma.pl", title: "Oferta", minutes: 60, ...range, agenda: "1. Ceny\n2. Termin", attachment: f, sessionHash: S, conversationId: "", now: new Date(), appOrigin: ORIGIN });
    if ("error" in r) throw new Error(r.error);
    const a = (await stores.actions.get(r.actionId))!;
    expect(a.summary).toContain("Agenda spotkania.pdf");
    expect(String(a.args.body)).toContain("1. Ceny");
    const res = await confirmAction(stores, googleExecutor(stores, deps().data, files), { sessionHash: S, id: r.actionId, step: 0, now: new Date() });
    expect(res).toMatchObject({ state: "done" });
    const up = calls.find((c) => /\/upload\/gmail\/v1\/users\/me\/messages\/send\?uploadType=media/.test(c.url))!;
    expect(up.body).toContain("multipart/mixed");
    expect(up.body).toContain(Buffer.from("%PDF-1.4 test").toString("base64"));
    const token = Buffer.from(up.body!.split("Content-Transfer-Encoding: base64\r\n\r\n")[1].split("\r\n--")[0].replace(/\r\n/g, ""), "base64").toString("utf8").match(/\/spotkanie\/([A-Za-z0-9_-]+)/)![1];
    expect(await publicMeeting(stores, token, new Date())).toMatchObject({ agenda: "1. Ceny\n2. Termin", file: { name: "Agenda spotkania.pdf" } });
    const m = (await stores.meetings.get(r.meetingId))!;
    await answerMeeting(stores, { token, picked: [m.offered[0].start], note: null, now: new Date() });
    const b = await proposeBooking(stores, { meetingId: r.meetingId, start: m.offered[0].start, sessionHash: S, now: new Date() });
    if ("error" in b) throw new Error(b.error);
    expect((await stores.actions.get(b.actionId))!.args.description).toContain("1. Ceny");
  });
  it("brak pliku w magazynie: czytelny błąd, nic nie wychodzi", async () => {
    const { MemoryAudioStorage } = await import("@/lib/audio/storage");
    const r = await createMeetingRequest(deps(), { email: "anna@firma.pl", title: "Oferta", minutes: 60, ...range, attachment: { id: "00000000-0000-4000-8000-000000000000", name: "a.pdf", type: "application/pdf", size: 10 }, sessionHash: S, conversationId: "", now: new Date(), appOrigin: ORIGIN });
    if ("error" in r) throw new Error(r.error);
    const res = await confirmAction(stores, googleExecutor(stores, deps().data, new MemoryAudioStorage()), { sessionHash: S, id: r.actionId, step: 0, now: new Date() });
    expect(res).toMatchObject({ state: "failed", action: { result: expect.stringContaining("Pliku agendy") } });
    expect(calls.some((c) => /messages\/send/.test(c.url))).toBe(false);
  });
  it("nazwy i rodzaje plików", async () => {
    const { cleanFileName, checkAgendaFile } = await import("@/lib/meeting/agenda");
    expect(cleanFileName("../../etc/Plan.DOCX")).toMatchObject({ name: "Plan.DOCX" });
    expect(cleanFileName("wirus.exe")).toBeNull();
    expect(cleanFileName(".pdf")).toBeNull();
    expect(checkAgendaFile({ id: "x", name: "a.pdf", size: 1 })).toBeNull();
    expect(checkAgendaFile({ id: "00000000-0000-4000-8000-000000000000", name: "a.pdf", size: 16 * 1024 * 1024 })).toBeNull();
  });
  it("stopka z ustawień w mailach Spotkania", async () => {
    await stores.settings.put({ ...(await stores.settings.get()), mailSignature: "Piotr B.\ntel. 600 000 000" });
    const r = await createMeetingRequest(deps(), { email: "anna@firma.pl", title: "Oferta", minutes: 60, ...range, sessionHash: S, conversationId: "", now: new Date(), appOrigin: ORIGIN });
    if ("error" in r) throw new Error(r.error);
    expect(String((await stores.actions.get(r.actionId))!.args.body)).toContain("Piotr B.\ntel. 600 000 000");
    const d = mailDraft("odwolanie", { title: "X", minutes: 30, booked: null }, "p@x.pl", "Piotr B.");
    expect(d.body).toContain("Piotr B.");
    expect(d.body).not.toContain("p@x.pl");
    expect(mailDraft("odwolanie", { title: "X", minutes: 30, booked: null }, "p@x.pl").body).toContain("p@x.pl");
  });
});

describe("usunięcie umówionego spotkania z kalendarza", () => {
  it("delete_event na wpisie spotkania: Google powiadamia gościa, spotkanie odwołane", async () => {
    const { meetingId } = await booked();
    const a = {
      id: "del1", tool: "delete_event" as const, accountId: "acc1", args: { calendarId: "primary", eventId: "new1" }, summary: "Usunąć", warning: null, destructive: true,
      confirmationsNeeded: 1 as const, confirmationsGiven: 0, status: "pending" as const, sessionHash: S, conversationId: "", result: null, createdAt: new Date(), expireAt: new Date(Date.now() + 60_000),
    };
    await stores.actions.create(a);
    expect(await confirm("del1")).toMatchObject({ state: "done", action: { result: expect.stringContaining("odwołanie") } });
    expect(calls.some((c) => c.method === "DELETE" && /\/events\/new1\?sendUpdates=all/.test(c.url))).toBe(true);
    expect((await stores.meetings.get(meetingId))!.status).toBe("cancelled");
  });
});
