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

describe("lista wydarzeń z wielu stron", () => {
  it("pobiera kolejne strony (długi okres), żeby zajęte terminy nie wyglądały na wolne", async () => {
    const { listEvents } = await import("@/lib/google/calendar");
    const urls: string[] = [];
    const ev = (id: string) => ({ id, summary: id, start: { dateTime: "2027-03-01T10:00:00Z" }, end: { dateTime: "2027-03-01T11:00:00Z" } });
    const f = (async (u: string | URL | Request) => {
      urls.push(String(u));
      const page = new URL(String(u)).searchParams.get("pageToken");
      return new Response(JSON.stringify(page ? { items: [ev("b")] } : { items: [ev("a")], nextPageToken: "p2" }), { status: 200 });
    }) as typeof fetch;
    const list = await listEvents(f, "t", "primary", new Date("2027-01-01"), new Date("2027-12-31"));
    expect(list.map((e) => e.id)).toEqual(["a", "b"]);
    expect(urls[1]).toContain("pageToken=p2");
  });
});
