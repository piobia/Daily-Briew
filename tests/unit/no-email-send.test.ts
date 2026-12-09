import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Aplikacja NIGDY nie wysyła maili. Ten test przeszukuje kod źródłowy
 * i blokuje build, jeśli pojawi się wywołanie wysyłki z Gmail API.
 */
const ROOTS = ["app", "lib", "components", "proxy.ts"];
const FORBIDDEN = [/messages\s*\.\s*send\s*\(/, /drafts\s*\.\s*send\s*\(/, /\/messages\/send/, /\/drafts\/send/, /gmail\.send/];

function files(p: string): string[] {
  const st = statSync(p);
  if (st.isFile()) return /\.(ts|tsx|js|mjs)$/.test(p) ? [p] : [];
  return readdirSync(p).flatMap((f) => files(join(p, f)));
}

describe("zakaz wysyłania maili", () => {
  it("kod nie zawiera wywołań wysyłki", () => {
    const hits: string[] = [];
    for (const f of ROOTS.flatMap(files)) {
      const src = readFileSync(f, "utf8");
      for (const re of FORBIDDEN) if (re.test(src)) hits.push(`${f}: ${re}`);
    }
    expect(hits).toEqual([]);
  });
});
