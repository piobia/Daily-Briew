import { describe, expect, it } from "vitest";
import { calendarWindow, startOfZonedDay, tzOffsetMinutes, zonedTime } from "@/lib/time";

describe("czas warszawski", () => {
  it("przesunięcie zimą i latem", () => {
    expect(tzOffsetMinutes(new Date("2026-01-15T12:00:00Z"))).toBe(60);
    expect(tzOffsetMinutes(new Date("2026-07-15T12:00:00Z"))).toBe(120);
  });

  it("okno kalendarza zimą: od północy do jutra 12:00", () => {
    const w = calendarWindow(new Date("2026-12-09T15:00:00Z"));
    expect(w.from.toISOString()).toBe("2026-12-08T23:00:00.000Z");
    expect(w.to.toISOString()).toBe("2026-12-10T11:00:00.000Z");
  });

  it("tuż po północy czasu polskiego to już nowy dzień", () => {
    const w = calendarWindow(new Date("2026-12-09T23:30:00Z"));
    expect(w.from.toISOString()).toBe("2026-12-09T23:00:00.000Z");
  });

  it("okno w dniu zmiany czasu na letni (29 marca 2026)", () => {
    const w = calendarWindow(new Date("2026-03-29T10:00:00Z"));
    expect(w.from.toISOString()).toBe("2026-03-28T23:00:00.000Z");
    expect(w.to.toISOString()).toBe("2026-03-30T10:00:00.000Z");
  });

  it("okno w dniu zmiany czasu na zimowy (25 października 2026)", () => {
    const w = calendarWindow(new Date("2026-10-25T10:00:00Z"));
    expect(w.from.toISOString()).toBe("2026-10-24T22:00:00.000Z");
    expect(w.to.toISOString()).toBe("2026-10-26T11:00:00.000Z");
  });

  it("zonedTime i startOfZonedDay", () => {
    expect(zonedTime(2026, 7, 1, 9, 30).toISOString()).toBe("2026-07-01T07:30:00.000Z");
    expect(startOfZonedDay(new Date("2026-07-01T21:59:00Z")).toISOString()).toBe("2026-06-30T22:00:00.000Z");
  });
});
