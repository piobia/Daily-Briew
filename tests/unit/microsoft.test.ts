import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildMicrosoftAuthUrl, microsoftOAuth, MicrosoftInvalidGrantError } from "@/lib/auth/microsoft";
import { accountMissing, accountOptionalMissing, hasFeature } from "@/lib/accounts/features";
import { msScopesFor, normalizeMsScope } from "@/lib/accounts/microsoft-connect";
import { graphToRrule, rruleToGraph } from "@/lib/microsoft/recurrence";
import { gmailTextToKql, microsoftCalendar, microsoftMail } from "@/lib/providers/microsoft";
import { mailWebUrl } from "@/lib/mail-link";
import { cutRecurrence } from "@/lib/commands/recurrence";
import { providerContract, type Fixture } from "../contract/provider-contract";

type Call = { url: string; method: string; body: unknown; headers: Record<string, string> };

const ME = "piotr@outlook.com";
const MSG = {
  id: "AAMkAD-msg1=",
  conversationId: "AAQkAD-conv1=",
  subject: "Umowa",
  from: { emailAddress: { name: "Anna Nowak", address: "Anna@Firma.pl" } },
  receivedDateTime: "2026-12-17T09:00:00Z",
  bodyPreview: "Dzień dobry",
  parentFolderId: "INBOX-ID",
  importance: "high",
  isDraft: false,
  internetMessageId: "<abc@firma.pl>",
  body: { contentType: "text", content: "Dzień dobry,\n\n\n\nproszę o podpis." },
};
const DRAFT = { ...MSG, id: "draft1", isDraft: true, receivedDateTime: "2026-12-17T10:00:00Z" };
const EVENT = {
  id: "ev1",
  iCalUId: "ical1",
  subject: "Spotkanie",
  start: { dateTime: "2026-12-20T09:30:00.0000000", timeZone: "Central European Standard Time" },
  end: { dateTime: "2026-12-20T10:30:00.0000000", timeZone: "Central European Standard Time" },
  isAllDay: false,
  showAs: "free",
  responseStatus: { response: "declined" },
  seriesMasterId: "master1",
  type: "occurrence",
};

function fakeGraph(fail?: number) {
  const calls: Call[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}));
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined, headers });
    const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
    if (fail) return json({ error: { code: "x" } }, fail);
    const u = new URL(url);
    const p = decodeURIComponent(u.pathname);
    if (p.endsWith("/mailFolders/inbox")) return json({ id: "INBOX-ID" });
    if (p.endsWith("/mailFolders/sentitems")) return json({ id: "SENT-ID" });
    if (p.endsWith("/messages") && u.searchParams.get("$filter")?.startsWith("conversationId")) return json({ value: [DRAFT, MSG] });
    if (p.endsWith("/messages")) return json({ value: [MSG, DRAFT] });
    if (p.includes("/createReply")) return json({ id: "newdraft" }, 201);
    if (p.includes("/move")) return json({ id: "moved" }, 201);
    if (p.endsWith("/me/calendars")) return json({ value: [{ id: "cal1", name: "Kalendarz", isDefaultCalendar: true, canEdit: true }] });
    if (p.includes("/calendarView")) return json({ value: [EVENT, { ...EVENT, id: "gone", isCancelled: true }] });
    if (p.endsWith("/accept") || p.endsWith("/decline")) return new Response(null, { status: 202 });
    if (p.includes("/me/events/") && (init?.method ?? "GET") === "GET") return json({ ...EVENT, isOrganizer: false, attendees: [{ emailAddress: { address: ME } }, { emailAddress: { address: "b@x.pl", name: "B" } }] });
    if (p.includes("/events")) return json({ ...EVENT, id: "new1" }, 201);
    return json({}, 404);
  }) as typeof fetch;
  return { fetcher, calls };
}

function fixture(): Fixture {
  const { fetcher } = fakeGraph();
  return {
    mail: microsoftMail(fetcher, "t"),
    calendar: microsoftCalendar(fetcher, "t", ME),
    failing: (status) => {
      const bad = fakeGraph(status).fetcher;
      return { mail: microsoftMail(bad, "t"), calendar: microsoftCalendar(bad, "t", ME) };
    },
    expected: { messageId: MSG.id, threadId: MSG.conversationId, fromAddress: "anna@firma.pl", subject: "Umowa", calendarId: "cal1", eventId: "ev1", eventTitle: "Spotkanie" },
  };
}

describe("kontrakt wtyczki: Microsoft", () => {
  providerContract(fixture);
});

describe("wtyczka Microsoft: poczta", () => {
  it("lista: folder, filtr daty, sortowanie; bez szkiców; etykiety INBOX i IMPORTANT", async () => {
    const { fetcher, calls } = fakeGraph();
    const list = await microsoftMail(fetcher, "t").search({ folder: "inbox", after: new Date("2026-12-01T00:00:00Z") }, 20);
    expect(list.map((m) => m.id)).toEqual([MSG.id]);
    expect(list[0].labelIds).toEqual(["INBOX", "IMPORTANT"]);
    const u = new URL(calls.find((c) => c.url.includes("/mailFolders/inbox/messages"))!.url);
    expect(u.searchParams.get("$filter")).toBe("receivedDateTime ge 2026-12-01T00:00:00.000Z");
    expect(u.searchParams.get("$orderby")).toBe("receivedDateTime desc");
    expect(u.searchParams.get("$search")).toBeNull();
  });

  it("wyszukiwanie tekstu idzie przez $search (KQL), bez $filter", async () => {
    const { fetcher, calls } = fakeGraph();
    await microsoftMail(fetcher, "t").search({ text: "from:anna umowa", participants: ["a@b.pl"] }, 10);
    const u = new URL(calls.find((c) => c.url.includes("/me/messages?"))!.url);
    expect(u.searchParams.get("$search")).toBe('"from:anna umowa (participants:a@b.pl)"');
    expect(u.searchParams.get("$filter")).toBeNull();
  });

  it("zapytania w stylu Gmaila zamieniane na KQL", () => {
    const now = Date.parse("2026-12-18T12:00:00Z");
    expect(gmailTextToKql("faktura newer_than:30d has:attachment", now)).toBe("faktura received>=2026-11-18 hasattachments:true");
    expect(gmailTextToKql('in:inbox "oferta" -label:x after:2026/12/01', now)).toBe("oferta received>=2026-12-01");
  });

  it("wątek: ostatnia wiadomość z tekstem, Message-ID i bez szkiców", async () => {
    const { fetcher } = fakeGraph();
    const t = await microsoftMail(fetcher, "t").getThreadLatest(MSG.conversationId);
    expect(t?.id).toBe(MSG.id);
    expect(t?.messageIdHeader).toBe("<abc@firma.pl>");
    expect(t?.text).toBe("Dzień dobry,\n\nproszę o podpis.");
  });

  it("wersja robocza przez createReply (nic nie wysyła), kosz = przeniesienie do deleteditems", async () => {
    const { fetcher, calls } = fakeGraph();
    const mail = microsoftMail(fetcher, "t");
    expect(await mail.createReplyDraft(MSG.conversationId, { to: "anna@firma.pl", subject: "Re: Umowa", inReplyTo: null, references: null, body: "OK" })).toBe("newdraft");
    const draft = calls.find((c) => c.url.includes("/createReply"))!;
    expect(draft.body).toEqual({ message: { toRecipients: [{ emailAddress: { address: "anna@firma.pl" } }] }, comment: "OK" });
    await mail.trashThread(MSG.conversationId);
    const moves = calls.filter((c) => c.url.includes("/move"));
    expect(moves).toHaveLength(1);
    expect(moves[0].body).toEqual({ destinationId: "deleteditems" });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });
});

describe("wtyczka Microsoft: kalendarz", () => {
  it("czas lokalny warszawski, odrzucone, „dostępny”, seria; anulowane pominięte", async () => {
    const { fetcher, calls } = fakeGraph();
    const evs = await microsoftCalendar(fetcher, "t", ME).listEvents("cal1", new Date("2026-12-01T00:00:00Z"), new Date("2026-12-31T00:00:00Z"));
    expect(evs).toHaveLength(1);
    expect(evs[0].start.toISOString()).toBe("2026-12-20T08:30:00.000Z");
    expect(evs[0].declined).toBe(true);
    expect(evs[0].transparent).toBe(true);
    expect(evs[0].recurringEventId).toBe("master1");
    expect(calls[0].headers.Prefer).toBe('outlook.timezone="Central European Standard Time"');
  });

  it("nowe wydarzenie: czas lokalny + strefa, reguła w formacie Outlooka, bez gości", async () => {
    const { fetcher, calls } = fakeGraph();
    await microsoftCalendar(fetcher, "t", ME).insertEvent("cal1", {
      title: "Basen",
      start: new Date("2026-12-22T17:00:00Z"),
      end: new Date("2026-12-22T18:00:00Z"),
      recurrence: "RRULE:FREQ=WEEKLY;BYDAY=TU,TH;COUNT=10",
    });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toContain("/me/calendars/cal1/events");
    expect(post.body).toMatchObject({
      subject: "Basen",
      start: { dateTime: "2026-12-22T18:00:00", timeZone: "Central European Standard Time" },
      isAllDay: false,
      recurrence: { pattern: { type: "weekly", interval: 1, daysOfWeek: ["tuesday", "thursday"] }, range: { type: "numbered", startDate: "2026-12-22", numberOfOccurrences: 10 } },
    });
    expect(post.body).not.toHaveProperty("attendees");
  });

  it("odpowiedź na zaproszenie: accept z powiadomieniem organizatora", async () => {
    const { fetcher, calls } = fakeGraph();
    expect(await microsoftCalendar(fetcher, "t", ME).respondToEvent("cal1", "ev1", "accepted")).toBe(true);
    const c = calls.find((x) => x.url.endsWith("/accept"))!;
    expect(c.body).toEqual({ sendResponse: true });
  });

  it("liczba gości pomija mnie", async () => {
    const { fetcher } = fakeGraph();
    const ev = await microsoftCalendar(fetcher, "t", ME).getEvent("cal1", "ev1");
    expect(ev?.guestCount).toBe(1);
  });
});

describe("powtarzanie RRULE ↔ Outlook", () => {
  it("typowe reguły w obie strony", () => {
    expect(rruleToGraph(["RRULE:FREQ=DAILY;INTERVAL=2"], "2026-12-20")).toEqual({ pattern: { type: "daily", interval: 2 }, range: { type: "noEnd", startDate: "2026-12-20" } });
    expect(rruleToGraph(["RRULE:FREQ=MONTHLY;UNTIL=20270630"], "2026-12-15")).toEqual({
      pattern: { type: "absoluteMonthly", interval: 1, dayOfMonth: 15 },
      range: { type: "endDate", startDate: "2026-12-15", endDate: "2027-06-30" },
    });
    expect(rruleToGraph(["RRULE:FREQ=YEARLY"], "2026-03-08")?.pattern).toEqual({ type: "absoluteYearly", interval: 1, dayOfMonth: 8, month: 3 });
    expect(graphToRrule(rruleToGraph(["RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5"], "2026-12-21"))).toEqual(["RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5"]);
  });

  it("reguły, których Outlook nie ma, są odrzucane (null), a nie zmieniane", () => {
    expect(rruleToGraph(["RRULE:FREQ=MONTHLY;BYDAY=2TU"], "2026-12-08")).toBeNull();
    expect(rruleToGraph(["RRULE:FREQ=WEEKLY", "EXDATE:20261229"], "2026-12-22")).toBeNull();
    expect(rruleToGraph(["RRULE:FREQ=HOURLY"], "2026-12-22")).toBeNull();
  });

  it("„usuń to i następne”: seria kończy się dzień przed usuwanym wystąpieniem", () => {
    // Wystąpienie 2026-12-29 o 18:00 w Warszawie (17:00 UTC).
    const cut = cutRecurrence(["RRULE:FREQ=WEEKLY;BYDAY=TU"], new Date("2026-12-29T17:00:00Z"), false);
    expect(rruleToGraph(cut, "2026-12-01", 18 * 60)?.range).toEqual({ type: "endDate", startDate: "2026-12-01", endDate: "2026-12-28" });
    // Całodniowe: UNTIL to już poprzedni dzień.
    const cutDay = cutRecurrence(["RRULE:FREQ=DAILY"], new Date("2026-12-28T23:00:00Z"), true);
    expect(rruleToGraph(cutDay, "2026-12-01", 0)?.range.endDate).toBe("2026-12-28");
  });
});

describe("OAuth i uprawnienia Microsoft", () => {
  it("adres zgody: PKCE S256, odpowiedź w zapytaniu, zakresy podstawowe bez wysyłki", () => {
    const url = new URL(buildMicrosoftAuthUrl({ clientId: "cid", redirectUri: "https://app/cb", scopes: msScopesFor([]), state: "s", verifier: "v".repeat(48) }));
    expect(url.origin + url.pathname).toBe("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("response_mode")).toBe("query");
    const scopes = url.searchParams.get("scope")!.split(" ");
    expect(scopes).toContain("offline_access");
    expect(scopes).toContain("Mail.Read");
    expect(scopes).not.toContain("Mail.Send");
    expect(scopes).not.toContain("Mail.ReadWrite");
  });

  it("włączenie funkcji dokłada tylko jej zakres i nie gubi przyznanych", () => {
    expect(msScopesFor(["https://graph.microsoft.com/Mail.Send"], ["compose"])).toEqual(expect.arrayContaining(["Mail.ReadWrite", "Mail.Send"]));
    expect(normalizeMsScope("https://graph.microsoft.com/Mail.Read")).toBe("mail.read");
  });

  it("uprawnienia konta niezależnie od dostawcy", () => {
    const ms = { provider: "microsoft" as const, grantedScopes: ["openid", "Mail.Read", "Calendars.ReadWrite", "Mail.ReadWrite"] };
    expect(accountMissing(ms)).toEqual([]);
    expect(hasFeature(ms, "compose")).toBe(true);
    expect(hasFeature(ms, "send")).toBe(false);
    expect(accountOptionalMissing(ms)).toEqual(["send"]);
    expect(accountMissing({ provider: "microsoft", grantedScopes: ["Mail.Read"] })).toEqual(["Calendars.ReadWrite"]);
  });

  it("invalid_grant i interaction_required oznaczają ponowne podłączenie", async () => {
    for (const error of ["invalid_grant", "interaction_required"]) {
      const f = (async () => new Response(JSON.stringify({ error }), { status: 400 })) as unknown as typeof fetch;
      await expect(microsoftOAuth("c", "s", f).refresh("rt", ["Mail.Read"])).rejects.toBeInstanceOf(MicrosoftInvalidGrantError);
    }
  });

  it("odświeżenie zwraca nowy refresh token (rotacja)", async () => {
    const f = (async () => new Response(JSON.stringify({ access_token: "at", refresh_token: "rt2", scope: "Mail.Read" }), { status: 200 })) as unknown as typeof fetch;
    expect(await microsoftOAuth("c", "s", f).refresh("rt", ["Mail.Read"])).toEqual({ accessToken: "at", refreshToken: "rt2", scope: "Mail.Read" });
  });
});

describe("linki do poczty", () => {
  it("Gmail z authuser, Outlook osobisty i firmowy", () => {
    expect(mailWebUrl({ email: "a@gmail.com" }, "t1")).toBe("https://mail.google.com/mail/?authuser=a%40gmail.com#all/t1");
    expect(mailWebUrl({ email: "a@outlook.com", provider: "microsoft" }, "t1")).toBe("https://outlook.live.com/mail/0/inbox");
    expect(mailWebUrl({ email: "a@firma.pl", provider: "microsoft" }, "t1")).toBe("https://outlook.office.com/mail/inbox");
  });
});

describe("granica wtyczek: Microsoft Graph", () => {
  function files(p: string): string[] {
    const st = statSync(p);
    if (st.isFile()) return /\.(ts|tsx)$/.test(p) ? [p] : [];
    return readdirSync(p).flatMap((f) => files(join(p, f)));
  }
  it("Graph wołają tylko wtyczka, podłączanie konta i plik wysyłki", () => {
    const allowed = new Set([join("lib", "accounts", "microsoft-connect.ts"), join("lib", "meeting", "send-mail.ts")]);
    const hits = ["app", "lib", "components"]
      .flatMap(files)
      .filter((f) => !f.startsWith(join("lib", "microsoft")) && !f.startsWith(join("lib", "providers")) && !allowed.has(f))
      .filter((f) => /microsoft\/http"|graph\.microsoft\.com\/v1\.0/.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
});
