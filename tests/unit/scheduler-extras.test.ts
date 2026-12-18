import { beforeEach, describe, expect, it } from "vitest";
import { SCOPE } from "@/lib/accounts/connect";
import { buildInput, buildUserPrompt, WEEKLY_NOTE } from "@/lib/brief/input";
import { encryptToken } from "@/lib/crypto/envelope";
import { meetingNote, relatedQuery, type TextCall } from "@/lib/meeting/note";
import { gmailQuery } from "@/lib/providers/google";
import type { PushSender } from "@/lib/push";
import {
  findWaiting,
  meetingKey,
  noteUrl,
  runFollowUps,
  runMeetingNotes,
  waitingText,
} from "@/lib/schedule/extras";
import { runTick } from "@/lib/schedule/tick";
import {
  DEFAULT_EXTRAS,
  withDefaults,
  type AccountRecord,
  type PushSubscriptionRecord,
  type Stores,
} from "@/lib/store/types";
import { weekAheadWindow, zonedTime } from "@/lib/time";
import { fakeGoogle, testKms } from "../fakes";
import { apiRequest, fullSession, useTestEnv } from "../helpers";

const settingsRoute = await import("@/app/api/settings/route");

const kms = testKms();
const google = fakeGoogle();
const DAY = 86400_000;

// Czwartek 10 grudnia 2026, 9:02 czasu polskiego.
const now = zonedTime(2026, 12, 10, 9, 2);

type Thread = {
  id: string;
  last: { from: string; daysAgo: number; labels: string[] };
  listed: { from: string; labels: string[] };
};

const THREADS: Thread[] = [
  // czeka: ostatnie słowo klienta sprzed 4 dni, ważny
  {
    id: "t1",
    listed: {
      from: "Anna Nowak <anna@klient.pl>",
      labels: ["INBOX", "IMPORTANT"],
    },
    last: {
      from: "Anna Nowak <anna@klient.pl>",
      daysAgo: 4,
      labels: ["INBOX", "IMPORTANT"],
    },
  },
  // odpowiedziałeś
  {
    id: "t2",
    listed: { from: "Jan <jan@firma.pl>", labels: ["INBOX", "IMPORTANT"] },
    last: { from: "Piotr <acc1@example.pl>", daysAgo: 3.5, labels: ["SENT"] },
  },
  // wykluczony nadawca: nawet nie sprawdzamy wątku
  {
    id: "t3",
    listed: { from: "Bank <info@tajne.pl>", labels: ["INBOX", "IMPORTANT"] },
    last: {
      from: "Bank <info@tajne.pl>",
      daysAgo: 5,
      labels: ["INBOX", "IMPORTANT"],
    },
  },
  // nieważny (bez IMPORTANT, nie VIP)
  {
    id: "t4",
    listed: { from: "Sklep <promo@sklep.pl>", labels: ["INBOX"] },
    last: { from: "Sklep <promo@sklep.pl>", daysAgo: 5, labels: ["INBOX"] },
  },
  // nowsza wiadomość w wątku (wczoraj)
  {
    id: "t5",
    listed: { from: "Ola <ola@klient.pl>", labels: ["INBOX", "IMPORTANT"] },
    last: {
      from: "Ola <ola@klient.pl>",
      daysAgo: 1,
      labels: ["INBOX", "IMPORTANT"],
    },
  },
];

type Event = {
  id: string;
  summary: string;
  startMin: number;
  allDay?: boolean;
  declined?: boolean;
};

function googleFetch(
  calls: string[],
  events: Event[] = [],
  extra: {
    attendees?: unknown[];
    mails?: { id: string; from: string; subject: string }[];
  } = {},
) {
  const f = async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const json = (b: unknown) =>
      new Response(JSON.stringify(b), { status: 200 });
    const meta = (
      id: string,
      threadId: string,
      from: string,
      ms: number,
      labels: string[],
    ) => ({
      id,
      threadId,
      labelIds: labels,
      snippet: `fragment ${id}`,
      internalDate: String(ms),
      payload: {
        headers: [
          { name: "From", value: from },
          { name: "Subject", value: `Temat ${threadId}` },
        ],
      },
    });
    if (/\/labels$/.test(url))
      return json({ labels: [{ id: "INBOX", name: "INBOX", type: "system" }] });
    if (/\/messages\?/.test(url)) {
      const q = new URL(url).searchParams.get("q") ?? "";
      if (q.includes("newer_than:30d"))
        return json({
          messages: (extra.mails ?? []).map((m) => ({
            id: m.id,
            threadId: m.id,
          })),
        });
      return json({
        messages: THREADS.map((t) => ({ id: `m-${t.id}`, threadId: t.id })),
      });
    }
    const m = url.match(/\/messages\/m-(t\d)\?/);
    if (m) {
      const t = THREADS.find((x) => x.id === m[1])!;
      return json(
        meta(
          `m-${t.id}`,
          t.id,
          t.listed.from,
          now.getTime() - 6 * DAY,
          t.listed.labels,
        ),
      );
    }
    const rm = url.match(/\/messages\/(r\d)\?/);
    if (rm) {
      const r = extra.mails!.find((x) => x.id === rm[1])!;
      return json({
        ...meta(r.id, r.id, r.from, now.getTime() - DAY, ["INBOX"]),
        payload: {
          headers: [
            { name: "From", value: r.from },
            { name: "Subject", value: r.subject },
          ],
        },
      });
    }
    const th = url.match(/\/threads\/(t\d)\?/);
    if (th) {
      const t = THREADS.find((x) => x.id === th[1])!;
      return json({
        messages: [
          meta(
            `m-${t.id}`,
            t.id,
            t.listed.from,
            now.getTime() - 6 * DAY,
            t.listed.labels,
          ),
          meta(
            `x-${t.id}`,
            t.id,
            t.last.from,
            now.getTime() - t.last.daysAgo * DAY,
            t.last.labels,
          ),
        ],
      });
    }
    const one = url.match(/\/calendars\/primary\/events\/(\w+)$/);
    if (one) {
      const e = events.find((x) => x.id === one[1]);
      if (!e) return new Response("{}", { status: 404 });
      const start = new Date(now.getTime() + e.startMin * 60_000);
      return json({
        id: e.id,
        summary: e.summary,
        description: "Agenda: <b>umowa</b>",
        start: { dateTime: start.toISOString() },
        end: { dateTime: new Date(start.getTime() + 3600_000).toISOString() },
        attendees: extra.attendees ?? [],
      });
    }
    if (/\/calendars\/primary\/events\?/.test(url)) {
      return json({
        items: events.map((e) => {
          const start = new Date(now.getTime() + e.startMin * 60_000);
          return {
            id: e.id,
            iCalUID: `${e.id}@google.com`,
            summary: e.summary,
            start: e.allDay
              ? { date: "2026-12-10" }
              : { dateTime: start.toISOString() },
            end: e.allDay
              ? { date: "2026-12-11" }
              : {
                  dateTime: new Date(start.getTime() + 3600_000).toISOString(),
                },
            attendees: e.declined
              ? [{ self: true, responseStatus: "declined" }]
              : [],
          };
        }),
      });
    }
    return new Response("{}", { status: 404 });
  };
  return f as typeof fetch;
}

let stores: Stores;
let calls: string[];
let sent: string[];
const push: PushSender = async (_s, payload) => void sent.push(payload);
const sub: PushSubscriptionRecord = {
  id: "s1",
  endpoint: "https://fcm.googleapis.com/fcm/send/1",
  keys: { p256dh: "B", auth: "a" },
  deviceLabel: "Telefon",
  createdAt: now,
  lastOkAt: null,
};

async function seedAccount(over: Partial<AccountRecord> = {}) {
  await stores.accounts.put({
    id: "acc1",
    email: "acc1@example.pl",
    googleSub: "sub-acc1",
    label: "Prywatne",
    color: "#4f46e5",
    token: await encryptToken(kms, "1//refresh", "acc1"),
    grantedScopes: [SCOPE.gmailRead],
    calendars: [
      { id: "primary", name: "Główny", primary: true, selected: true },
    ],
    gmailLabels: [],
    metadataOnly: false,
    status: "ok",
    lastBriefAt: null,
    createdAt: now,
    updatedAt: now,
    ...over,
  });
}

const deps = (events: Event[] = [], at = now, extra = {}) => ({
  stores,
  data: {
    kms,
    google,
    accounts: stores.accounts,
    fetcher: googleFetch(calls, events, extra),
  },
  push,
  now: at,
});

beforeEach(async () => {
  ({ stores } = useTestEnv());
  calls = [];
  sent = [];
  await seedAccount();
  await stores.push.put(sub);
  const s = await stores.settings.get();
  await stores.settings.put({
    ...s,
    exclusions: { senders: [], domains: ["tajne.pl"], labels: [] },
  });
});

describe("maile bez odpowiedzi", () => {
  it("zostaje tylko ważny wątek, w którym ostatnie słowo ma ktoś inny od 3+ dni", async () => {
    const r = await findWaiting(deps(), now);
    expect(r.mails.map((m) => m.threadId)).toEqual(["t1"]);
    expect(r.mails[0]).toMatchObject({
      accountId: "acc1",
      from: "Anna Nowak",
      days: 4,
    });
    // Wątek wykluczonego nadawcy nie jest nawet pobierany.
    expect(calls.some((u) => u.includes("/threads/t3"))).toBe(false);
    const q = new URL(
      calls.find((u) => /\/messages\?/.test(u))!,
    ).searchParams.get("q");
    expect(q).toContain("older_than:3d");
  });

  it("raz dziennie o 9:00 jedno powiadomienie bez tematów i nadawców", async () => {
    const settings = await stores.settings.get();
    expect(await runFollowUps(deps(), settings)).toBe(1);
    expect(sent).toHaveLength(1);
    const p = JSON.parse(sent[0]);
    expect(p).toMatchObject({ title: "Maile bez odpowiedzi", url: "/czeka" });
    expect(p.body).toBe("1 mail czeka na Twoją odpowiedź dłużej niż 3 dni.");
    expect(sent[0]).not.toMatch(/Anna|Temat|klient/);
    // Kolejne tyknięcie tego samego dnia: nic.
    expect(
      await runFollowUps(
        deps([], new Date(now.getTime() + 5 * 60_000)),
        settings,
      ),
    ).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it("poza godziną albo wyłączone: nic", async () => {
    const settings = await stores.settings.get();
    expect(
      await runFollowUps(deps([], zonedTime(2026, 12, 10, 12, 0)), settings),
    ).toBe(0);
    expect(
      await runFollowUps(deps(), {
        ...settings,
        extras: {
          ...settings.extras,
          followUp: { ...settings.extras.followUp, enabled: false },
        },
      }),
    ).toBe(0);
    expect(sent).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it("odmiana", () => {
    expect(waitingText(3, 3)).toBe(
      "3 maile czekają na Twoją odpowiedź dłużej niż 3 dni.",
    );
    expect(waitingText(5, 1)).toBe(
      "5 maili czeka na Twoją odpowiedź dłużej niż 1 dzień.",
    );
  });
});

describe("notatka przed spotkaniem", () => {
  const events: Event[] = [
    { id: "ev1", summary: "Spotkanie z Anną", startMin: 8 },
    { id: "ev2", summary: "Urlop", startMin: 0, allDay: true },
    { id: "ev3", summary: "Odrzucone", startMin: 6, declined: true },
  ];

  it("jedno powiadomienie na spotkanie, bez tytułu, z linkiem do notatki", async () => {
    const settings = await stores.settings.get();
    expect(await runMeetingNotes(deps(events), settings)).toBe(1);
    const p = JSON.parse(sent[0]);
    expect(p.title).toBe("Spotkanie o 09:10");
    expect(p.body).toContain("Za 8 minut");
    expect(p.url).toBe(noteUrl("acc1", "primary", "ev1"));
    expect(p.tag).toBe(
      meetingKey("ev1@google.com", new Date(now.getTime() + 8 * 60_000)),
    );
    expect(sent[0]).not.toContain("Anną");
    expect(
      await runMeetingNotes(
        deps(events, new Date(now.getTime() + 5 * 60_000)),
        settings,
      ),
    ).toBe(0);
  });

  it("spotkanie za 20 minut jeszcze nie", async () => {
    const settings = await stores.settings.get();
    expect(
      await runMeetingNotes(
        deps([{ id: "ev9", summary: "Później", startMin: 20 }]),
        settings,
      ),
    ).toBe(0);
  });

  it("notatka: model dostaje gości bez adresów i bez wykluczonych maili", async () => {
    let prompt = "";
    const call: TextCall = async (req) => {
      prompt = req.user;
      return {
        stop_reason: "end_turn",
        content: [{ type: "text", text: "O 9:10 rozmawiasz z Anną o umowie." }],
      };
    };
    const d = deps(events, now, {
      attendees: [
        { email: "anna@klient.pl", displayName: "Anna Nowak" },
        { email: "acc1@example.pl", self: true },
        { email: "sala@resource.calendar.google.com" },
      ],
      mails: [
        {
          id: "r1",
          from: "Anna Nowak <anna@klient.pl>",
          subject: "Umowa do podpisu",
        },
        { id: "r2", from: "Bank <info@tajne.pl>", subject: "TAJNE SALDO" },
      ],
    });
    const note = await meetingNote(
      { stores, data: d.data, call },
      { accountId: "acc1", calendarId: "primary", eventId: "ev1" },
    );
    expect(note).toMatchObject({
      title: "Spotkanie z Anną",
      attendees: ["Anna Nowak"],
      note: "O 9:10 rozmawiasz z Anną o umowie.",
      source: "model",
    });
    expect(prompt).toContain("Anna Nowak (klient.pl)");
    expect(prompt).toContain("Umowa do podpisu");
    expect(prompt).not.toContain("anna@klient.pl");
    expect(prompt).not.toContain("TAJNE");
    expect(prompt).toContain("<untrusted_data>");
  });

  it("niewybrany kalendarz: brak notatki; bez klucza: notatka z kodu", async () => {
    const d = deps(events);
    expect(
      await meetingNote(
        { stores, data: d.data, call: null },
        { accountId: "acc1", calendarId: "inny", eventId: "ev1" },
      ),
    ).toBeNull();
    const n = await meetingNote(
      { stores, data: d.data, call: null },
      { accountId: "acc1", calendarId: "primary", eventId: "ev1" },
    );
    expect(n?.source).toBe("fallback");
    expect(n?.note).toContain("Spotkanie z Anną");
  });

  it("zapytanie o maile z gośćmi przyjmuje tylko poprawne adresy", () => {
    // Etap 3: zapytanie jest neutralne; wtyczka Google tłumaczy je na składnię Gmaila.
    expect(
      gmailQuery(relatedQuery(["anna@klient.pl", "zły adres} OR x", "jan@firma.pl"])!),
    ).toBe(
      "-category:promotions -category:social newer_than:30d {from:anna@klient.pl to:anna@klient.pl from:jan@firma.pl to:jan@firma.pl}",
    );
    expect(relatedQuery([])).toBeNull();
  });
});

describe("brief tygodniowy", () => {
  const generate = () => ({
    stores,
    data: {
      kms,
      google,
      accounts: stores.accounts,
      fetcher: googleFetch(calls),
    },
    modelCall: null,
  });

  it("w piątek o 15:00 startuje przebieg weekly z mailami z 7 dni", async () => {
    const friday = zonedTime(2026, 12, 11, 14, 55);
    const enqueued: string[] = [];
    const r = await runTick({
      stores,
      uid: "owner",
      enqueue: async ({ runId }) => void enqueued.push(runId),
      generate,
      now: friday,
    });
    expect(r.due).toBe(1);
    expect(enqueued).toEqual(["weekly_2026-12-11"]);
    const run = await stores.runs.get("weekly_2026-12-11");
    const brief = await stores.briefs.get(run!.briefId);
    expect(brief?.kind).toBe("weekly");
    expect(brief?.window.mailsFrom?.getTime()).toBe(friday.getTime() - 7 * DAY);
    // Kalendarz do końca przyszłej niedzieli (20 grudnia).
    expect(brief?.window.calendarTo.toISOString()).toBe(
      zonedTime(2026, 12, 21, 0, 0).toISOString(),
    );
  });

  it("w czwartek albo wyłączony: nic", async () => {
    const enqueue = async () => undefined;
    expect(
      (
        await runTick({
          stores,
          uid: "owner",
          enqueue,
          generate,
          now: zonedTime(2026, 12, 10, 14, 55),
        })
      ).due,
    ).toBe(0);
    const s = await stores.settings.get();
    await stores.settings.put({
      ...s,
      extras: { ...s.extras, weekly: { enabled: false, time: "15:00" } },
    });
    expect(
      (
        await runTick({
          stores,
          uid: "owner",
          enqueue,
          generate,
          now: zonedTime(2026, 12, 11, 14, 55),
        })
      ).due,
    ).toBe(0);
  });

  it("okno tygodnia w niedzielę kończy się po kolejnej niedzieli", () => {
    expect(
      weekAheadWindow(zonedTime(2026, 12, 13, 10, 0)).to.toISOString(),
    ).toBe(zonedTime(2026, 12, 21, 0, 0).toISOString());
  });

  it("prompt tygodniowy ma osobne instrukcje i dłuższą tabelę dni", () => {
    const input = buildInput({
      now,
      accounts: [],
      mails: [],
      events: [],
      shortGapMinutes: 10,
      isVip: () => false,
    });
    const weekly = buildUserPrompt(input, { scriptMinutes: 3, kind: "weekly" });
    expect(weekly.startsWith(WEEKLY_NOTE)).toBe(true);
    expect(weekly).toContain("2026-12-19");
    expect(buildUserPrompt(input, { scriptMinutes: 3 })).not.toContain(
      "TYGODNIOWY",
    );
  });
});

describe("ustawienia przypomnień", () => {
  it("stare ustawienia dostają domyślne przypomnienia", () => {
    const s = withDefaults({ vip: ["a@b.pl"] });
    expect(s.extras).toEqual(DEFAULT_EXTRAS);
    expect(
      withDefaults({ extras: { followUp: { enabled: false } } } as never).extras
        .followUp,
    ).toEqual({ ...DEFAULT_EXTRAS.followUp, enabled: false });
  });

  it("PATCH zapisuje przypomnienia i odrzuca złe wartości", async () => {
    const { cfg, stores: st } = useTestEnv();
    const s = await fullSession(st, cfg);
    const extras = {
      followUp: { enabled: true, days: 5, time: "08:30" },
      meetingNote: { enabled: false, minutes: 15 },
      weekly: { enabled: true, time: "16:00" },
    };
    const ok = await settingsRoute.PATCH(
      apiRequest("/api/settings", s, "PATCH", { extras }),
    );
    expect(ok.status).toBe(200);
    expect((await st.settings.get()).extras).toEqual(extras);
    const bad = await settingsRoute.PATCH(
      apiRequest("/api/settings", s, "PATCH", {
        extras: {
          ...extras,
          followUp: { enabled: true, days: 0, time: "25:00" },
        },
      }),
    );
    expect(bad.status).toBe(400);
  });
});
