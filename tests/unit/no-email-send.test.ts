import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Aplikacja wysyła maile WYŁĄCZNIE w funkcji „Umów spotkanie” (zaproszenie i potwierdzenie
 * terminu, każde po „Potwierdź”). Ten test blokuje build, jeśli wysyłka pojawi się
 * gdziekolwiek poza lib/meeting/send-mail.ts albo jeśli ktoś inny niż wykonawca
 * potwierdzonych akcji zaimportuje ten plik.
 */
const ROOTS = ["app", "lib", "components", "proxy.ts"];
const SENDER = join("lib", "meeting", "send-mail.ts");
const SEND_CALLS = [
  /messages\s*\.\s*send\s*\(/,
  /drafts\s*\.\s*send\s*\(/,
  /\/messages\/send/,
  /\/drafts\/send/,
  // Microsoft Graph (etap 4): sendMail, wysłanie szkicu i odpowiedzi wysyłane od razu (reply/replyAll/forward).
  /\/sendMail/i,
  /\/send["'`?]/,
  /\/(reply|replyAll|forward)["'`?/]/,
];
/** Nazwa zakresu może się pojawić tylko w definicji zakresów i jego opisie na ekranie Konta. */
const SCOPE_ALLOWED = new Set([SENDER, join("lib", "accounts", "connect.ts"), join("lib", "accounts", "microsoft-connect.ts"), join("components", "AccountsManager.tsx")]);
// lib/registration/mail.ts: maile o wniosku o konto (akceptacja / odmowa), decyzja z 2026-12-18.
const IMPORT_ALLOWED = new Set([SENDER, join("lib", "commands", "actions.ts"), join("lib", "registration", "mail.ts")]);

function files(p: string): string[] {
  const st = statSync(p);
  if (st.isFile()) return /\.(ts|tsx|js|mjs)$/.test(p) ? [p] : [];
  return readdirSync(p).flatMap((f) => files(join(p, f)));
}

describe("wysyłka maili tylko w jednym miejscu", () => {
  const all = ROOTS.flatMap(files);

  it("wywołania wysyłki są tylko w lib/meeting/send-mail.ts", () => {
    const hits: string[] = [];
    for (const f of all) {
      if (f === SENDER) continue;
      const src = readFileSync(f, "utf8");
      for (const re of SEND_CALLS) if (re.test(src)) hits.push(`${f}: ${re}`);
      if (/gmail\.send/.test(src) && !SCOPE_ALLOWED.has(f)) hits.push(`${f}: gmail.send`);
      if (/Mail\.Send/.test(src) && !SCOPE_ALLOWED.has(f)) hits.push(`${f}: Mail.Send`);
    }
    expect(hits).toEqual([]);
  });

  it("send-mail importuje tylko wykonawca potwierdzonych akcji", () => {
    const hits = all.filter((f) => !IMPORT_ALLOWED.has(f) && /(from|import)\s*\(?\s*["'][^"']*meeting\/send-mail["']/.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });

  it("plik wysyłki faktycznie istnieje i wysyła przez Gmail API i Microsoft Graph", () => {
    const src = readFileSync(SENDER, "utf8");
    expect(src).toMatch(/\/messages\/send/);
    expect(src).toMatch(/\/me\/sendMail/);
  });
});
