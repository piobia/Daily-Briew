import { describe, expect, it } from "vitest";
import { simplePage } from "@/lib/http";

describe("simplePage", () => {
  it("ma oprawę aplikacji, pasek postępu i ścisłe CSP z nonce", async () => {
    const res = simplePage(200, "Logowanie", "<p>Kończę logowanie…</p>", { progress: true, script: "1" });
    const html = await res.text();
    const csp = res.headers.get("Content-Security-Policy")!;
    const nonce = /style-src 'nonce-([^']+)'/.exec(csp)![1];
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain(`script-src 'nonce-${nonce}'`);
    expect(html).toContain(`<style nonce="${nonce}">`);
    expect(html).toContain(`<script nonce="${nonce}">1</script>`);
    expect(html).toContain('class="mark"');
    expect(html).toContain("Daily<span>Brief</span>");
    expect(html).toContain('role="progressbar"');
    expect(html).not.toMatch(/style="/); // atrybuty style zablokowałoby CSP
  });

  it("bez paska i skryptu, gdy nie trzeba", async () => {
    const html = await simplePage(403, "Brak dostępu", "<p>x</p>").text();
    expect(html).not.toContain("progressbar");
    expect(html).not.toContain("<script");
  });
});
