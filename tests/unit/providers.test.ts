import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildGmailQuery } from "@/lib/google/gmail";
import { providerOf } from "@/lib/providers";
import { gmailQuery, googleCalendar, googleMail } from "@/lib/providers/google";
import { providerContract } from "../contract/provider-contract";
import { fakeFetch } from "../fakes";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const msg = {
  id: "m1",
  threadId: "t1",
  internalDate: String(Date.UTC(2026, 11, 17, 9)),
  snippet: "Dzień dobry",
  labelIds: ["INBOX", "IMPORTANT"],
  payload: {
    mimeType: "text/plain",
    headers: [
      { name: "From", value: "Anna Nowak <anna@klient.pl>" },
      { name: "Subject", value: "Oferta" },
      { name: "Message-ID", value: "<abc@klient.pl>" },
    ],
    body: { data: b64("Treść maila") },
  },
};

function googleFixture() {
  const routes: [RegExp, unknown][] = [
    [/\/gmail\/v1\/users\/me\/labels$/, { labels: [{ id: "INBOX", name: "INBOX", type: "system" }, { id: "Label_1", name: "Klienci", type: "user" }] }],
    [/\/gmail\/v1\/users\/me\/messages\?/, { messages: [{ id: "m1", threadId: "t1" }] }],
    [/\/gmail\/v1\/users\/me\/messages\/m1/, msg],
    [/\/gmail\/v1\/users\/me\/threads\/t1/, { messages: [msg] }],
    [/\/calendar\/v3\/users\/me\/calendarList/, { items: [{ id: "primary", summary: "Piotr", primary: true, accessRole: "owner" }] }],
    [/\/calendar\/v3\/calendars\/primary\/events/, { items: [{ id: "e1", summary: "Spotkanie", start: { dateTime: "2026-12-18T10:00:00+01:00" }, end: { dateTime: "2026-12-18T11:00:00+01:00" } }] }],
  ];
  const fetcher = fakeFetch(routes);
  const failing = (status: number) => {
    const f = (async () => new Response("{}", { status })) as unknown as typeof fetch;
    return { mail: googleMail(f, "tok"), calendar: googleCalendar(f, "tok") };
  };
  return {
    mail: googleMail(fetcher, "tok"),
    calendar: googleCalendar(fetcher, "tok"),
    failing,
    expected: { messageId: "m1", threadId: "t1", fromAddress: "anna@klient.pl", subject: "Oferta", calendarId: "primary", eventId: "e1", eventTitle: "Spotkanie" },
  };
}

describe("kontrakt wtyczki: Google", () => {
  providerContract(googleFixture);
});

describe("wtyczka Google: zapytania jak przed etapem 3", () => {
  it("brief: to samo zapytanie co dotychczasowe buildGmailQuery", () => {
    const after = new Date(Date.UTC(2026, 11, 17, 6));
    const skip = ["promotions", "social", "updates"] as const;
    expect(gmailQuery({ folder: "inbox", skip: [...skip], after })).toBe(buildGmailQuery({ after }));
    expect(gmailQuery({ folder: "inbox", orLabels: ["Klienci", "Projekty/Brief 2026"], skip: [...skip], after })).toBe(buildGmailQuery({ after, labels: ["Klienci", "Projekty/Brief 2026"] }));
  });

  it("przypomnienia: to samo zapytanie co dotychczas", () => {
    expect(gmailQuery({ folder: "inbox", skip: ["promotions", "social", "updates"], olderThanDays: 3, newerThanDays: 17 })).toBe(
      "in:inbox -category:promotions -category:social -category:updates older_than:3d newer_than:17d",
    );
  });

  it("wolny tekst użytkownika trafia do wyszukiwarki bez zmian", () => {
    expect(gmailQuery({ text: "from:anna umowa" })).toBe("from:anna umowa");
    expect(gmailQuery({ folder: "inbox" })).toBe("in:inbox");
  });
});

describe("dostawca konta", () => {
  it("konta sprzed etapu 3 (bez pola) to Google: bez migracji danych", () => {
    expect(providerOf({})).toBe("google");
    expect(providerOf({ provider: "google" })).toBe("google");
  });
});

describe("granica wtyczek", () => {
  function files(p: string): string[] {
    const st = statSync(p);
    if (st.isFile()) return /\.(ts|tsx)$/.test(p) ? [p] : [];
    return readdirSync(p).flatMap((f) => files(join(p, f)));
  }
  // Wolno: narzędzia ogólne (mapLimit, typ Fetcher, parseFrom, pamięć listy wydarzeń), wysyłka w jednym pliku.
  const ALLOWED = /import (type )?\{[^}]*\} from "(\.\.\/|\.\/|@\/lib\/)google\/(http|calendar-cache|gmail)"/;
  it("aplikacja nie woła API Google wprost, tylko przez lib/providers", () => {
    const hits: string[] = [];
    for (const f of ["app", "lib", "components"].flatMap(files)) {
      if (f.startsWith(join("lib", "google")) || f.startsWith(join("lib", "providers")) || f === join("lib", "meeting", "send-mail.ts")) continue;
      const src = readFileSync(f, "utf8");
      for (const line of src.split("\n").filter((l) => /from "[^"]*google\/(gmail|calendar|http)"/.test(l))) {
        const ok = ALLOWED.test(line) && !/\b(list|get|insert|patch|delete|create|trash|respond|add)[A-Z]\w*\b/.test(line.replace(/getMessage|mapLimit/g, ""));
        if (!ok) hits.push(`${f}: ${line.trim()}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
