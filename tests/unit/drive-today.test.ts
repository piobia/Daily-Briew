import { beforeEach, describe, expect, it } from "vitest";
import { setKmsForTests } from "@/lib/crypto";
import { encryptToken } from "@/lib/crypto/envelope";
import { speakToday, todayItems, type TodayItem } from "@/lib/drive";
import { speakNotes } from "@/lib/speak-pl";
import { DEFAULT_SETTINGS, type Stores } from "@/lib/store/types";
import { fakeGoogle, testKms } from "../fakes";
import { useTestEnv } from "../helpers";

const kms = testKms();
let stores: Stores;

/** Dziś 11.12.2026, teraz 12:30 w Warszawie. */
const NOW = new Date("2026-12-11T11:30:00Z");
const ev = (id: string, start: string, end: string, extra: object = {}) => ({ id, summary: id, start: { dateTime: start }, end: { dateTime: end }, ...extra });
const ITEMS = [
  ev("rano", "2026-12-11T09:00:00+01:00", "2026-12-11T10:00:00+01:00"),
  ev("trwa", "2026-12-11T12:00:00+01:00", "2026-12-11T13:00:00+01:00"),
  ev("Dentysta", "2026-12-11T17:00:00+01:00", "2026-12-11T18:00:00+01:00"),
  ev("odrzucone", "2026-12-11T15:00:00+01:00", "2026-12-11T16:00:00+01:00", { attendees: [{ self: true, responseStatus: "declined" }] }),
  { id: "urlop", summary: "Urlop Ani", start: { date: "2026-12-11" }, end: { date: "2026-12-12" } },
];

const fetcher = (async (input: string | URL | Request) => {
  const url = String(input);
  if (/\/events\?/.test(url)) {
    const max = new URL(url).searchParams.get("timeMax")!;
    expect(new Date(max).getTime()).toBe(new Date("2026-12-11T23:00:00Z").getTime());
    return new Response(JSON.stringify({ items: ITEMS }), { status: 200 });
  }
  return new Response("{}", { status: 404 });
}) as typeof fetch;

beforeEach(async () => {
  stores = useTestEnv().stores;
  setKmsForTests(kms);
  await stores.settings.put({ ...DEFAULT_SETTINGS });
  await stores.accounts.put({
    id: "acc1",
    email: "acc1@example.pl",
    googleSub: "sub-acc1",
    label: "Prywatne",
    color: "#4f46e5",
    token: await encryptToken(kms, "1//refresh", "acc1"),
    grantedScopes: [],
    calendars: [{ id: "primary", name: "Prywatne", primary: true, selected: true }],
    gmailLabels: [],
    metadataOnly: false,
    status: "ok",
    lastBriefAt: null,
    createdAt: new Date(2026, 0, 1),
    updatedAt: new Date(2026, 0, 1),
  });
});

describe("tryb jazdy: kalendarz na dziś", () => {
  it("tylko reszta dnia: bez zakończonych i odrzuconych, trwające oznaczone jako teraz", async () => {
    const items = await todayItems({ stores, data: { kms, google: fakeGoogle(), accounts: stores.accounts, fetcher } }, NOW);
    expect(items.map((i) => i.title)).toEqual(["Urlop Ani", "trwa", "Dentysta"]);
    expect(items.find((i) => i.title === "trwa")!.now).toBe(true);
    expect(items.find((i) => i.title === "Dentysta")!.now).toBe(false);
  });

  it("zdanie na głos", () => {
    const mk = (title: string, start: string, end: string, over: Partial<TodayItem> = {}): TodayItem => ({ title, start, end, allDay: false, account: "", color: "", now: false, ...over });
    expect(speakToday([])).toBe("Na dziś nic więcej w kalendarzu.");
    expect(
      speakToday([
        mk("spotkanie z Anną", "2026-12-11T13:00:00Z", "2026-12-11T14:00:00Z", { now: true }),
        mk("dentysta", "2026-12-11T16:00:00Z", "2026-12-11T17:00:00Z"),
      ]),
    ).toBe("Do końca dnia masz jeszcze dwie rzeczy: teraz spotkanie z Anną do piętnastej i o siedemnastej dentysta.");
    expect(speakToday([mk("dentysta", "2026-12-11T16:00:00Z", "2026-12-11T17:00:00Z")])).toBe("Do końca dnia masz jeszcze jedną rzecz: o siedemnastej dentysta.");
  });

  it("notatki na głos", () => {
    expect(speakNotes([])).toBe("Nie masz nic do zrobienia w notatkach.");
    expect(speakNotes([{ text: "mleko" }])).toBe("Do zrobienia masz jedną rzecz: mleko.");
    expect(speakNotes([{ text: "mleko" }, { text: "chleb" }, { text: "masło" }])).toBe("Do zrobienia masz trzy punkty: mleko, chleb i masło.");
    expect(speakNotes(Array.from({ length: 12 }, (_, i) => ({ text: `p${i}` })))).toMatch(/^Do zrobienia masz dwanaście punktów: .* i jeszcze dwa\.$/);
  });
});

describe("polszczyzna na głos", () => {
  it("liczebniki z rodzajem i godziny słowami", async () => {
    const { count, numberWords, spokenTime } = await import("@/lib/speak-pl");
    expect(count(2, "jedną rzecz", "rzeczy", "rzeczy", "f")).toBe("dwie rzeczy");
    expect(count(2, "jeden punkt", "punkty", "punktów")).toBe("dwa punkty");
    expect(count(5, "jedną rzecz", "rzeczy", "rzeczy", "f")).toBe("pięć rzeczy");
    expect(count(22, "jedną rzecz", "rzeczy", "rzeczy", "f")).toBe("dwadzieścia dwie rzeczy");
    expect(count(12, "jeden punkt", "punkty", "punktów")).toBe("dwanaście punktów");
    expect(numberWords(21, "f")).toBe("dwadzieścia jeden");
    expect(numberWords(105)).toBe("sto pięć");
    expect(spokenTime(14, 30)).toBe("czternastej trzydzieści");
    expect(spokenTime(9, 5)).toBe("dziewiątej zero pięć");
    expect(spokenTime(0, 0)).toBe("północy");
  });
});
