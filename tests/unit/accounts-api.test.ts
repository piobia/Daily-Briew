import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encryptToken } from "@/lib/crypto/envelope";
import { setKmsForTests } from "@/lib/crypto";
import { DEFAULT_SETTINGS, type AccountRecord, type Stores } from "@/lib/store/types";
import { fakeFetch, fakeGoogle, testKms } from "../fakes";
import { apiRequest, fullSession, request, useTestEnv } from "../helpers";

const google = fakeGoogle();
vi.mock("@/lib/auth/google", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/google")>()), googleOAuth: () => google }));

const accountsRoute = await import("@/app/api/accounts/route");
const accountRoute = await import("@/app/api/accounts/[id]/route");
const connectRoute = await import("@/app/api/accounts/connect/route");
const settingsRoute = await import("@/app/api/settings/route");
const previewRoute = await import("@/app/api/preview/route");

const kms = testKms();
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function seedAccount(stores: Stores, patch: Partial<AccountRecord> = {}) {
  const id = patch.id ?? "acc1";
  const rec: AccountRecord = {
    id,
    email: "biuro@certisec.net",
    googleSub: "sub",
    label: "Firma",
    color: "#4f46e5",
    token: await encryptToken(kms, "1//refresh-secret", id),
    grantedScopes: [
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/gmail.compose",
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    ],
    calendars: [
      { id: "primary", name: "Główny", primary: true, selected: true },
      { id: "inny", name: "Inny", primary: false, selected: false },
    ],
    gmailLabels: [],
    metadataOnly: false,
    status: "ok",
    lastBriefAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...patch,
  };
  await stores.accounts.put(rec);
  return rec;
}

describe("API kont i ustawień", () => {
  let stores: Stores;
  let s: Awaited<ReturnType<typeof fullSession>>;

  beforeEach(async () => {
    const env = useTestEnv();
    stores = env.stores;
    setKmsForTests(kms);
    s = await fullSession(stores, env.cfg);
    google.revoked = [];
    google.invalidGrant = false;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setKmsForTests(null);
  });

  it("bez sesji 401, z sesją po samym Google 403", async () => {
    expect((await accountsRoute.GET(request("/api/accounts"))).status).toBe(401);
    const { createSession } = await import("@/lib/session");
    const half = await createSession(stores.sessions, (await import("@/lib/config")).getConfig(), { stage: "google", email: "owner@gmail.com" });
    expect((await accountsRoute.GET(request("/api/accounts", { cookie: half.id }))).status).toBe(403);
  });

  it("lista kont nie zawiera tokenu", async () => {
    await seedAccount(stores);
    const res = await accountsRoute.GET(apiRequest("/api/accounts", s));
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).toContain("biuro@certisec.net");
    expect(text).not.toMatch(/token|ciphertext|wrappedDek/);
  });

  it("podłączanie wymaga tokenu CSRF i zwraca adres Google", async () => {
    const noCsrf = await connectRoute.POST(apiRequest("/api/accounts/connect", { ...s, csrf: "zly" }, "POST", {}));
    expect(noCsrf.status).toBe(403);
    const res = await connectRoute.POST(apiRequest("/api/accounts/connect", s, "POST", {}));
    const { url } = (await res.json()) as { url: string };
    expect(new URL(url).searchParams.get("access_type")).toBe("offline");
    expect((await stores.sessions.get(s.hash))!.oauth?.purpose).toBe("connect");
  });

  it("PATCH zmienia tylko wybór kalendarzy, nie dopisuje obcych", async () => {
    await seedAccount(stores);
    const res = await accountRoute.PATCH(
      apiRequest("/api/accounts/acc1", s, "PATCH", {
        label: "Certisec",
        metadataOnly: true,
        calendars: [
          { id: "inny", selected: true },
          { id: "podrzucony", selected: true },
        ],
      }),
      ctx("acc1"),
    );
    expect(res.status).toBe(200);
    const acc = (await stores.accounts.get("acc1"))!;
    expect(acc.label).toBe("Certisec");
    expect(acc.metadataOnly).toBe(true);
    expect(acc.calendars.map((c) => [c.id, c.selected])).toEqual([
      ["primary", true],
      ["inny", true],
    ]);
  });

  it("PATCH odrzuca nieznane pola i złe wartości", async () => {
    await seedAccount(stores);
    for (const body of [{ token: "x" }, { color: "red" }, { label: "" }]) {
      expect((await accountRoute.PATCH(apiRequest("/api/accounts/acc1", s, "PATCH", body), ctx("acc1"))).status).toBe(400);
    }
  });

  it("DELETE unieważnia token w Google i usuwa konto", async () => {
    await seedAccount(stores);
    const res = await accountRoute.DELETE(apiRequest("/api/accounts/acc1", s, "DELETE"), ctx("acc1"));
    expect(await res.json()).toEqual({ ok: true, revoked: true });
    expect(google.revoked).toEqual(["1//refresh-secret"]);
    expect(await stores.accounts.get("acc1")).toBeNull();
  });

  it("ustawienia: normalizacja list i walidacja", async () => {
    const res = await settingsRoute.PATCH(
      apiRequest("/api/settings", s, "PATCH", {
        vip: [" Anna@Klient.pl ", "anna@klient.pl"],
        exclusions: { senders: [], domains: ["@Bank.PL"], labels: ["Newslettery"] },
        shortGapMinutes: 15,
      }),
    );
    expect(res.status).toBe(200);
    expect(await stores.settings.get()).toEqual({
      ...DEFAULT_SETTINGS,
      vip: ["anna@klient.pl"],
      exclusions: { senders: [], domains: ["bank.pl"], labels: ["newslettery"] },
      shortGapMinutes: 15,
    });
    expect((await settingsRoute.PATCH(apiRequest("/api/settings", s, "PATCH", { shortGapMinutes: -1 }))).status).toBe(400);
  });

  describe("podgląd danych", () => {
    function gmailAndCalendar(calls: string[]) {
      return fakeFetch(
        [
          [/\/labels$/, { labels: [{ id: "INBOX", name: "INBOX", type: "system" }, { id: "Label_9", name: "Klienci", type: "user" }] }],
          [/\/messages\?/, { messages: [{ id: "m1", threadId: "t1" }, { id: "m2", threadId: "t2" }] }],
          [
            /\/messages\/m1/,
            { id: "m1", threadId: "t1", labelIds: ["INBOX", "Label_9"], snippet: "Poufny fragment", internalDate: String(Date.now()), payload: { headers: [{ name: "From", value: "Anna <anna@klient.pl>" }, { name: "Subject", value: "Oferta" }] } },
          ],
          [
            /\/messages\/m2/,
            { id: "m2", threadId: "t2", labelIds: ["INBOX"], snippet: "Wyciąg", internalDate: String(Date.now()), payload: { headers: [{ name: "From", value: "Bank <noreply@bank.pl>" }, { name: "Subject", value: "Saldo" }] } },
          ],
          [/calendars\/primary\/events/, { items: [{ id: "e1", summary: "Zarząd", start: { dateTime: new Date().toISOString() }, end: { dateTime: new Date(Date.now() + 3600_000).toISOString() } }] }],
        ],
        calls,
      );
    }

    it("wykluczone maile odpadają, VIP jest ważny, kalendarz z wybranych", async () => {
      await seedAccount(stores);
      await stores.settings.put({ ...DEFAULT_SETTINGS, vip: ["@klient.pl"], exclusions: { senders: [], domains: ["bank.pl"], labels: [] }, shortGapMinutes: 10 });
      const calls: string[] = [];
      vi.stubGlobal("fetch", gmailAndCalendar(calls));
      const res = await previewRoute.GET(apiRequest("/api/preview", s));
      const body = (await res.json()) as { mails: { id: string; important: boolean; labels: string[]; snippet: string }[]; events: { title: string }[]; accounts: { excludedCount: number }[] };
      expect(body.mails.map((m) => m.id)).toEqual(["m1"]);
      expect(body.mails[0]).toMatchObject({ important: true, labels: ["Klienci"], snippet: "Poufny fragment" });
      expect(body.accounts[0].excludedCount).toBe(1);
      expect(body.events.map((e) => e.title)).toEqual(["Zarząd"]);
      expect(calls.some((u) => u.includes("calendars/inny"))).toBe(false);
      expect(JSON.stringify(body)).not.toContain("Saldo");
    });

    it("tryb „tylko metadane” nie zwraca fragmentu", async () => {
      await seedAccount(stores, { metadataOnly: true });
      vi.stubGlobal("fetch", gmailAndCalendar([]));
      const body = (await (await previewRoute.GET(apiRequest("/api/preview", s))).json()) as { mails: { snippet: string | null }[] };
      expect(body.mails.every((m) => m.snippet === null)).toBe(true);
      expect(JSON.stringify(body)).not.toContain("Poufny");
    });

    it("unieważniony token oznacza konto do ponownego podłączenia i nie woła API", async () => {
      await seedAccount(stores);
      google.invalidGrant = true;
      const calls: string[] = [];
      vi.stubGlobal("fetch", gmailAndCalendar(calls));
      const body = (await (await previewRoute.GET(apiRequest("/api/preview", s))).json()) as { accounts: { error: string }[] };
      expect(body.accounts[0].error).toBe("needs_reconnect");
      expect((await stores.accounts.get("acc1"))!.status).toBe("needs_reconnect");
      expect(calls).toEqual([]);
    });
  });
});
