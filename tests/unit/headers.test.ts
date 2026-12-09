import { describe, expect, it } from "vitest";
import { proxy } from "@/proxy";
import { pageCsp } from "@/lib/security/headers";
import { request } from "../helpers";

describe("nagłówki bezpieczeństwa", () => {
  it("CSP produkcyjne: nonce, frame-ancestors 'none', bez unsafe-eval", () => {
    const csp = pageCsp("abc", false);
    expect(csp).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toContain("unsafe-inline");
  });

  it("strona bez ciasteczka przekierowuje na /login", () => {
    const res = proxy(request("/"));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });

  it("strona z ciasteczkiem dostaje CSP, HSTS, noindex i no-store", () => {
    const res = proxy(request("/", { cookie: "x".repeat(43) }));
    expect(res.headers.get("content-security-policy")).toMatch(/nonce-/);
    expect(res.headers.get("strict-transport-security")).toContain("max-age=63072000");
    expect(res.headers.get("x-robots-tag")).toContain("noindex");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("strona logowania jest dostępna bez ciasteczka", () => {
    const res = proxy(request("/login"));
    expect(res.status).toBe(200);
  });

  it("polityka prywatności jest dostępna bez ciasteczka", () => {
    const res = proxy(request("/prywatnosc"));
    expect(res.status).toBe(200);
  });

  it("API dostaje restrykcyjne CSP i no-store", () => {
    const res = proxy(request("/api/session"));
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });
});
