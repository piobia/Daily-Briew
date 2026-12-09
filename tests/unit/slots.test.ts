import { describe, expect, it } from "vitest";
import { dueSlots, isoWeekday, slotInstant } from "@/lib/schedule/slots";
import type { SlotRecord } from "@/lib/store/types";

const slot = (time: string, patch: Partial<SlotRecord> = {}): SlotRecord => ({
  id: "poranny",
  label: "Poranny",
  time,
  days: [1, 2, 3, 4, 5, 6, 7],
  enabled: true,
  type: "full",
  windowHours: 24,
  createdAt: new Date(),
  ...patch,
});

describe("chwila slotu i zmiana czasu", () => {
  it("zwykły dzień: zima +1, lato +2", () => {
    expect(slotInstant(2026, 12, 10, 7, 0).toISOString()).toBe("2026-12-10T06:00:00.000Z");
    expect(slotInstant(2027, 6, 10, 7, 0).toISOString()).toBe("2027-06-10T05:00:00.000Z");
  });

  it("28 marca 2027: 1:30 bez zmian, 2:30 nie istnieje i przesuwa się na 3:30, 3:30 zostaje", () => {
    expect(slotInstant(2027, 3, 28, 1, 30).toISOString()).toBe("2027-03-28T00:30:00.000Z");
    expect(slotInstant(2027, 3, 28, 2, 30).toISOString()).toBe("2027-03-28T01:30:00.000Z"); // 3:30 CEST
    expect(slotInstant(2027, 3, 28, 3, 30).toISOString()).toBe("2027-03-28T01:30:00.000Z");
  });

  it("31 października 2027: 2:30 występuje dwa razy, bierzemy pierwsze", () => {
    expect(slotInstant(2027, 10, 31, 1, 30).toISOString()).toBe("2027-10-30T23:30:00.000Z");
    expect(slotInstant(2027, 10, 31, 2, 30).toISOString()).toBe("2027-10-31T00:30:00.000Z"); // 2:30 CEST
    expect(slotInstant(2027, 10, 31, 3, 30).toISOString()).toBe("2027-10-31T02:30:00.000Z");
  });

  it("dzień tygodnia", () => {
    expect(isoWeekday(2026, 12, 9)).toBe(3); // środa
    expect(isoWeekday(2026, 12, 13)).toBe(7); // niedziela
  });
});

describe("które sloty startują", () => {
  const at = (iso: string) => new Date(iso);

  it("okno od 10 minut przed do 30 minut po", () => {
    const s = [slot("07:00")];
    expect(dueSlots(s, at("2026-12-10T05:49:00Z"))).toEqual([]);
    expect(dueSlots(s, at("2026-12-10T05:50:00Z"))[0].runId).toBe("poranny_2026-12-10");
    expect(dueSlots(s, at("2026-12-10T06:30:00Z"))).toHaveLength(1);
    expect(dueSlots(s, at("2026-12-10T06:31:00Z"))).toEqual([]);
  });

  it("wybrane dni tygodnia i wyłączone sloty", () => {
    const weekdays = slot("07:00", { days: [1, 2, 3, 4, 5] });
    expect(dueSlots([weekdays], at("2026-12-12T06:00:00Z"))).toEqual([]); // sobota
    expect(dueSlots([slot("07:00", { enabled: false })], at("2026-12-10T06:00:00Z"))).toEqual([]);
  });

  it("okno przez północ: slot 0:05 łapie tick o 23:58 dnia poprzedniego z datą następnego dnia", () => {
    const due = dueSlots([slot("00:05")], at("2026-12-10T22:58:00Z")); // 23:58 lokalnie 10.12
    expect(due.map((d) => d.runId)).toEqual(["poranny_2026-12-11"]);
  });

  it("jesienią drugie wystąpienie 2:30 ma ten sam klucz, więc nie da drugiego briefu", () => {
    const s = [slot("02:30")];
    const first = dueSlots(s, at("2027-10-31T00:30:00Z"));
    const second = dueSlots(s, at("2027-10-31T01:30:00Z")); // 2:30 CET, godzinę później
    expect(first[0].runId).toBe("poranny_2027-10-31");
    expect(second.map((d) => d.runId)).toEqual([]); // poza oknem pierwszego wystąpienia
  });

  it("wiosną slot 2:30 startuje o 3:30", () => {
    const s = [slot("02:30")];
    expect(dueSlots(s, at("2027-03-28T01:00:00Z"))).toEqual([]); // 3:00 CEST, 30 min przed
    expect(dueSlots(s, at("2027-03-28T01:25:00Z"))[0].runId).toBe("poranny_2027-03-28");
  });
});
