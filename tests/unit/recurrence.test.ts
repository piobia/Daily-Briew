import { describe, expect, it } from "vitest";
import { buildRule, dayOf, describeRepeat } from "@/lib/commands/recurrence";
import { zonedTime } from "@/lib/time";

// 2026-12-15 to wtorek.
const tue = zonedTime(2026, 12, 15, 16);

describe("wydarzenia cykliczne", () => {
  it("wtorki i czwartki bez końca", () => {
    expect(dayOf(tue)).toBe("TU");
    expect(buildRule({ freq: "weekly", days: ["TH", "TU"] }, tue)).toEqual({ rule: "RRULE:FREQ=WEEKLY;BYDAY=TU,TH" });
    expect(describeRepeat({ freq: "weekly", days: ["TU", "TH"] })).toBe("co tydzień w wtorki i czwartki, bez daty końca");
  });

  it("koniec datą (23:59 Warszawa, czas letni, w UTC) albo liczbą", () => {
    expect(buildRule({ freq: "daily", until: "2027-03-31" }, tue)).toEqual({ rule: "RRULE:FREQ=DAILY;UNTIL=20270331T215900Z" });
    expect(buildRule({ freq: "monthly", interval: 2, count: 6 }, tue)).toEqual({ rule: "RRULE:FREQ=MONTHLY;INTERVAL=2;COUNT=6" });
  });

  it("błędy: początek poza dniami, dni bez weekly, koniec przed początkiem, oba końce", () => {
    expect(buildRule({ freq: "weekly", days: ["MO"] }, tue)).toHaveProperty("error");
    expect(buildRule({ freq: "daily", days: ["TU"] }, tue)).toHaveProperty("error");
    expect(buildRule({ freq: "daily", until: "2026-12-01" }, tue)).toHaveProperty("error");
    expect(buildRule({ freq: "daily", until: "2027-01-01", count: 3 }, tue)).toHaveProperty("error");
  });
});
