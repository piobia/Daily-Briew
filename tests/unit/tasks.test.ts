import { beforeEach, describe, expect, it } from "vitest";
import { proposeTask, reminderStart, taskTitle } from "@/lib/brief/task";
import type { BriefRecord } from "@/lib/brief/types";
import { setKmsForTests } from "@/lib/crypto";
import { encryptToken } from "@/lib/crypto/envelope";
import type { AccountRecord, Stores } from "@/lib/store/types";
import { zonedDate, zonedTime } from "@/lib/time";
import { fakeGoogle, testKms } from "../fakes";
import { useTestEnv } from "../helpers";

const kms = testKms();
let stores: Stores;
const calls: string[] = [];
const fetcher = (async (u: string | URL | Request) => {
  calls.push(String(u));
  return new Response("{}", { status: 500 });
}) as typeof fetch;

function isoDay(offsetDays: number): string {
  const { y, m, d } = zonedDate(new Date());
  const t = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return t.toISOString().slice(0, 10);
}

async function seedAccount(id: string, label: string, createdAt: Date) {
  const rec: AccountRecord = {
    id, email: `${id}@example.pl`, googleSub: `sub-${id}`, label, color: "#4f46e5",
    token: await encryptToken(kms, "1//refresh", id), grantedScopes: [],
    calendars: [{ id: "primary", name: label, primary: true, selected: true }],
    gmailLabels: [], metadataOnly: false, status: "ok", lastBriefAt: null, createdAt, updatedAt: createdAt,
  };
  await stores.accounts.put(rec);
}

function brief(date: string | null, accountId = "acc2"): BriefRecord {
  return {
    id: "b1",
    status: "done",
    content: {
      version: 1,
      headline: "x",
      actionRequired: [{ ref: "m1", accountId, from: "Anna Nowak", ask: "Przesłać podpisaną umowę", deadline: { date, text: "do piątku" }, vip: false }],
      calendarNotes: [], otherEmails: [], proposedActions: [],
    },
  } as unknown as BriefRecord;
}

const deps = () => ({ stores, data: { kms, google: fakeGoogle(), accounts: stores.accounts, fetcher } });

beforeEach(async () => {
  stores = useTestEnv().stores;
  setKmsForTests(kms);
  calls.length = 0;
  await seedAccount("acc1", "Prywatne", new Date(2026, 0, 1));
  await seedAccount("acc2", "Firma", new Date(2026, 1, 1));
});

describe("zadania z maili do kalendarza", () => {
  it("termin w przyszłości: propozycja na 9:00, na koncie maila, nic nie zapisane w Google", async () => {
    const r = await proposeTask(deps(), { sessionHash: "s", brief: brief(isoDay(2)), ref: "m1", now: new Date() });
    expect(r.note).toBeNull();
    expect(r.action?.summary).toContain("Termin: Przesłać podpisaną umowę");
    expect(r.action?.summary).toContain("Firma");
    const rec = (await stores.actions.get(r.action!.id))!;
    expect(rec.tool).toBe("create_event");
    expect(rec.accountId).toBe("acc2");
    expect(rec.status).toBe("pending");
    const [y, m, d] = isoDay(2).split("-").map(Number);
    expect(rec.args.start).toBe(zonedTime(y, m, d, 9).toISOString());
    expect(calls).toEqual([]);
  });

  it("bez daty, minione i nieznane: brak propozycji", async () => {
    expect((await proposeTask(deps(), { sessionHash: "s", brief: brief(null), ref: "m1", now: new Date() })).action).toBeNull();
    expect((await proposeTask(deps(), { sessionHash: "s", brief: brief(isoDay(-2)), ref: "m1", now: new Date() })).note).toContain("minął");
    expect((await proposeTask(deps(), { sessionHash: "s", brief: brief(isoDay(2)), ref: "m9", now: new Date() })).action).toBeNull();
  });

  it("dziś po 9:00: najbliższa pełna godzina, po 21:00 już nie", () => {
    const [y, m, d] = [2026, 12, 10];
    expect(reminderStart("2026-12-10", zonedTime(y, m, d, 8))).toEqual(zonedTime(y, m, d, 9));
    expect(reminderStart("2026-12-10", zonedTime(y, m, d, 14, 20))).toEqual(zonedTime(y, m, d, 15));
    expect(reminderStart("2026-12-10", zonedTime(y, m, d, 21, 5))).toBeNull();
    expect(reminderStart("zła", new Date())).toBeNull();
  });

  it("tytuł skrócony do 120 znaków", () => {
    expect(taskTitle("a ".repeat(200)).length).toBeLessThanOrEqual(120);
  });
});
