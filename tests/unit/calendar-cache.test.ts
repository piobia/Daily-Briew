import { describe, expect, it } from "vitest";
import { cachedList, calendarChanged } from "@/lib/google/calendar-cache";
import { googleWrite } from "@/lib/google/http";

describe("pamięć list wydarzeń dla kontekstu asystenta", () => {
  it("druga komenda w ciągu minuty nie pyta Google; zapis i upływ minuty odświeżają", async () => {
    calendarChanged();
    let calls = 0;
    const load = async () => ++calls;
    const t0 = 1_000_000;
    expect(await cachedList("k", load, t0)).toBe(1);
    expect(await cachedList("k", load, t0 + 30_000)).toBe(1);
    expect(calls).toBe(1);
    // Zapis do kalendarza przez aplikację czyści pamięć.
    const fetcher = (async () => new Response("{}", { status: 200 })) as unknown as Parameters<typeof googleWrite>[0];
    await googleWrite(fetcher, "t", "PATCH", "https://www.googleapis.com/calendar/v3/x", "calendar-patch", {});
    expect(await cachedList("k", load, t0 + 31_000)).toBe(2);
    expect(await cachedList("k", load, t0 + 31_000 + 61_000)).toBe(3);
    // Zapis w trakcie pobierania: wynik nie zostaje zapamiętany.
    const slow = async () => {
      calendarChanged();
      return ++calls;
    };
    expect(await cachedList("s", slow, t0)).toBe(4);
    expect(await cachedList("s", load, t0 + 1)).toBe(5);
  });
});
