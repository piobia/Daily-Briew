import { describe, expect, it } from "vitest";
import { findConflicts, findShortGaps, mergeEvents } from "@/lib/data/schedule";
import { toCalEvent, type CalEvent } from "@/lib/google/calendar";

function ev(id: string, start: string, end: string, extra: Partial<CalEvent> = {}): CalEvent {
  return {
    id,
    iCalUID: id,
    calendarId: "primary",
    title: id,
    start: new Date(`2026-12-10T${start}:00+01:00`),
    end: new Date(`2026-12-10T${end}:00+01:00`),
    allDay: false,
    location: null,
    declined: false,
    transparent: false,
    recurringEventId: null,
    ...extra,
  };
}

describe("scalanie kalendarzy", () => {
  it("łączy konta i sortuje po czasie", () => {
    const m = mergeEvents([
      { accountId: "prywatne", events: [ev("b", "12:00", "13:00")] },
      { accountId: "firma", events: [ev("a", "09:00", "10:00")] },
    ]);
    expect(m.map((e) => [e.id, e.accountIds])).toEqual([
      ["a", ["firma"]],
      ["b", ["prywatne"]],
    ]);
  });

  it("to samo spotkanie na dwóch kontach pojawia się raz i nie jest konfliktem", () => {
    const m = mergeEvents([
      { accountId: "prywatne", events: [ev("x", "09:00", "10:00", { declined: true })] },
      { accountId: "firma", events: [ev("x", "09:00", "10:00")] },
    ]);
    expect(m).toHaveLength(1);
    expect(m[0].accountIds).toEqual(["prywatne", "firma"]);
    expect(m[0].declined).toBe(false);
    expect(findConflicts(m)).toEqual([]);
  });
});

describe("konflikty", () => {
  it("wykrywa nakładanie się wydarzeń z różnych kont", () => {
    const m = mergeEvents([
      { accountId: "prywatne", events: [ev("dentysta", "09:30", "10:30")] },
      { accountId: "firma", events: [ev("zarzad", "09:00", "10:00"), ev("klient", "11:00", "12:00")] },
    ]);
    expect(findConflicts(m).map((c) => [c.a.id, c.b.id])).toEqual([["zarzad", "dentysta"]]);
  });

  it("długie wydarzenie koliduje z kilkoma krótszymi", () => {
    const m = mergeEvents([{ accountId: "a", events: [ev("warsztat", "09:00", "13:00"), ev("k1", "10:00", "10:30"), ev("k2", "12:00", "12:30")] }]);
    expect(findConflicts(m).map((c) => c.b.id)).toEqual(["k1", "k2"]);
  });

  it("styk końca i początku to nie konflikt", () => {
    const m = mergeEvents([{ accountId: "a", events: [ev("a", "09:00", "10:00"), ev("b", "10:00", "11:00")] }]);
    expect(findConflicts(m)).toEqual([]);
  });

  it("pomija odrzucone, „dostępny” i całodniowe", () => {
    const m = mergeEvents([
      {
        accountId: "a",
        events: [
          ev("main", "09:00", "10:00"),
          ev("odrzucone", "09:00", "10:00", { declined: true }),
          ev("dostepny", "09:15", "09:45", { transparent: true }),
          ev("urlop", "00:00", "23:59", { allDay: true }),
        ],
      },
    ]);
    expect(findConflicts(m)).toEqual([]);
  });
});

describe("krótkie przerwy", () => {
  const m = mergeEvents([
    {
      accountId: "a",
      events: [ev("a", "09:00", "10:00"), ev("b", "10:05", "11:00"), ev("c", "11:00", "12:00"), ev("d", "12:30", "13:00")],
    },
  ]);
  it("przerwy poniżej progu, także zerowe", () => {
    expect(findShortGaps(m, 10).map((g) => [g.before.id, g.after.id, g.minutes])).toEqual([
      ["a", "b", 5],
      ["b", "c", 0],
    ]);
  });
  it("próg jest ostry: 30 min przy progu 30 nie jest krótką przerwą", () => {
    expect(findShortGaps(m, 30).map((g) => g.minutes)).toEqual([5, 0]);
  });
  it("przerwa liczona od końca najdłuższego trwającego bloku", () => {
    const n = mergeEvents([{ accountId: "a", events: [ev("dlugie", "09:00", "12:00"), ev("w-srodku", "10:00", "10:30"), ev("po", "12:05", "13:00")] }]);
    expect(findShortGaps(n, 10).map((g) => [g.before.id, g.after.id, g.minutes])).toEqual([["dlugie", "po", 5]]);
  });
});

describe("wydarzenie z API Kalendarza", () => {
  it("odwołane są pomijane, odrzucone oznaczone", () => {
    expect(toCalEvent({ id: "x", status: "cancelled", start: { dateTime: "2026-12-10T09:00:00+01:00" }, end: { dateTime: "2026-12-10T10:00:00+01:00" } }, "c")).toBeNull();
    const e = toCalEvent(
      {
        id: "y",
        start: { dateTime: "2026-12-10T09:00:00+01:00" },
        end: { dateTime: "2026-12-10T10:00:00+01:00" },
        attendees: [{ self: true, responseStatus: "declined" }],
      },
      "c",
    )!;
    expect(e.declined).toBe(true);
    expect(e.title).toBe("(bez tytułu)");
  });
  it("całodniowe zaczyna się o północy czasu warszawskiego", () => {
    const e = toCalEvent({ id: "z", start: { date: "2026-07-01" }, end: { date: "2026-07-02" } }, "c")!;
    expect(e.allDay).toBe(true);
    expect(e.start.toISOString()).toBe("2026-06-30T22:00:00.000Z");
  });
});
