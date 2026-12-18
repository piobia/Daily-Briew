import { expect, it } from "vitest";
import { ProviderApiError, type CalendarProvider, type MailProvider } from "@/lib/providers/types";

/**
 * Etap 3: testy kontraktu, które musi przejść każda wtyczka (dziś Google, potem Microsoft, IMAP/CalDAV).
 * Fabryka dostaje „skrzynkę” z jednym mailem i „kalendarz” z jednym wydarzeniem, przygotowane
 * w sposób właściwy dla danego dostawcy (np. podstawione odpowiedzi API).
 */
export type Fixture = {
  mail: MailProvider;
  calendar: CalendarProvider;
  /** Ta sama wtyczka, ale każde wywołanie API kończy się podanym statusem HTTP. */
  failing: (status: number) => { mail: MailProvider; calendar: CalendarProvider };
  /** Oczekiwane wartości z przygotowanych danych. */
  expected: { messageId: string; threadId: string; fromAddress: string; subject: string; calendarId: string; eventId: string; eventTitle: string };
};

export function providerContract(make: () => Fixture) {
  it("mail: search zwraca metadane w neutralnym kształcie (daty jako Date, nadawca rozbity)", async () => {
    const f = make();
    const list = await f.mail.search({ folder: "inbox" }, 10);
    expect(list.length).toBeGreaterThan(0);
    const m = list.find((x) => x.id === f.expected.messageId)!;
    expect(m).toBeTruthy();
    expect(m.threadId).toBe(f.expected.threadId);
    expect(m.date).toBeInstanceOf(Date);
    expect(Number.isNaN(m.date.getTime())).toBe(false);
    expect(m.from.address).toBe(f.expected.fromAddress);
    expect(m.from.domain).toBe(f.expected.fromAddress.split("@")[1]);
    expect(m.subject).toBe(f.expected.subject);
    expect(Array.isArray(m.labelIds)).toBe(true);
  });

  it("mail: etykiety mają id, nazwę i typ", async () => {
    const f = make();
    if (!f.mail.capabilities.labels) return;
    const labels = await f.mail.listLabels();
    for (const l of labels) {
      expect(typeof l.id).toBe("string");
      expect(typeof l.name).toBe("string");
      expect(["system", "user"]).toContain(l.type);
    }
  });

  it("mail: ostatnia wiadomość wątku ma nagłówki do odpowiedzi i tekst", async () => {
    const f = make();
    const t = await f.mail.getThreadLatest(f.expected.threadId);
    expect(t).not.toBeNull();
    expect(t!.from.address).toBe(f.expected.fromAddress);
    expect(t).toHaveProperty("messageIdHeader");
    expect(t).toHaveProperty("references");
    expect(t).toHaveProperty("replyTo");
    expect(typeof t!.text === "string" || t!.text === null).toBe(true);
  });

  it("kalendarz: lista kalendarzy i wydarzenia w neutralnym kształcie", async () => {
    const f = make();
    const cals = await f.calendar.listCalendars();
    expect(cals.some((c) => c.id === f.expected.calendarId)).toBe(true);
    const evs = await f.calendar.listEvents(f.expected.calendarId, new Date(2026, 0, 1), new Date(2027, 0, 1));
    const ev = evs.find((e) => e.id === f.expected.eventId)!;
    expect(ev).toBeTruthy();
    expect(ev.calendarId).toBe(f.expected.calendarId);
    expect(ev.title).toBe(f.expected.eventTitle);
    expect(ev.start).toBeInstanceOf(Date);
    expect(ev.end.getTime()).toBeGreaterThan(ev.start.getTime());
    expect(typeof ev.allDay).toBe("boolean");
    expect(typeof ev.declined).toBe("boolean");
    expect(typeof ev.transparent).toBe("boolean");
  });

  it("błędy API dostawcy są zawsze ProviderApiError ze statusem (aplikacja rozpoznaje 403/404 bez wiedzy o dostawcy)", async () => {
    const f = make();
    for (const status of [403, 404]) {
      const bad = f.failing(status);
      const e1 = await bad.mail.search({ folder: "inbox" }).catch((e: unknown) => e);
      expect(e1).toBeInstanceOf(ProviderApiError);
      expect((e1 as ProviderApiError).status).toBe(status);
      const e2 = await bad.calendar.listEvents(f.expected.calendarId, new Date(), new Date()).catch((e: unknown) => e);
      expect(e2).toBeInstanceOf(ProviderApiError);
      expect((e2 as ProviderApiError).status).toBe(status);
    }
  });

  it("deklaruje możliwości (capabilities) poczty i kalendarza", () => {
    const f = make();
    for (const k of ["labels", "categories", "importance", "drafts", "trash", "send"] as const) expect(typeof f.mail.capabilities[k]).toBe("boolean");
    for (const k of ["recurrence", "guests", "respond"] as const) expect(typeof f.calendar.capabilities[k]).toBe("boolean");
  });
}
