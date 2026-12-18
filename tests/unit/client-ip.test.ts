import { afterEach, describe, expect, it, vi } from "vitest";
import { clientIp, directAccessMode, inCidr, isInternalPath, lastHopPrefix, viaTrustedProxy } from "@/lib/security/client-ip";

const h = (xff?: string) => new Headers(xff ? { "x-forwarded-for": xff } : {});

afterEach(() => vi.unstubAllEnvs());

describe("adres klienta za Firebase Hosting", () => {
  it("przez Hosting: klient to wpis przed adresem proxy (jak w pomiarze z produkcji)", () => {
    expect(viaTrustedProxy(h("188.146.164.33,66.249.93.98"))).toBe(true);
    expect(clientIp(h("188.146.164.33,66.249.93.98"))).toBe("188.146.164.33");
  });

  it("podrobiony pierwszy wpis przez Hosting nic nie daje", () => {
    expect(clientIp(h("1.2.3.4,188.146.164.33,66.249.93.98"))).toBe("188.146.164.33");
  });

  it("wprost na run.app: liczy się ostatni wpis (dopisany przez Cloud Run), nie to, co wpisał klient", () => {
    expect(viaTrustedProxy(h("66.249.93.98,203.0.113.9"))).toBe(false);
    expect(clientIp(h("10.0.0.1,66.249.93.98,203.0.113.9"))).toBe("203.0.113.9");
    expect(clientIp(h())).toBe("unknown");
  });

  it("zakresy proxy można nadpisać zmienną TRUSTED_PROXY_CIDRS", () => {
    vi.stubEnv("TRUSTED_PROXY_CIDRS", "35.190.0.0/16");
    expect(viaTrustedProxy(h("188.146.164.33,66.249.93.98"))).toBe(false);
    expect(viaTrustedProxy(h("188.146.164.33,35.190.1.2"))).toBe(true);
  });

  it("sieci Google widziane w logach produkcji są uznane za proxy Hostingu", () => {
    for (const hop of ["66.249.93.98", "142.250.1.2", "142.251.9.9", "192.178.5.5", "192.179.1.1", "74.125.3.4"]) expect(viaTrustedProxy(h(`188.146.164.33,${hop}`))).toBe(true);
    expect(viaTrustedProxy(h("188.146.164.33,34.116.1.1"))).toBe(false); // Google Cloud (klienci): nie
  });

  it("CIDR i prefiks do logów", () => {
    expect(inCidr("66.249.95.255", "66.249.64.0/19")).toBe(true);
    expect(inCidr("66.249.96.0", "66.249.64.0/19")).toBe(false);
    expect(inCidr("nie-ip", "66.249.64.0/19")).toBe(false);
    expect(lastHopPrefix(h("188.146.164.33,66.249.93.98"))).toBe("66.249");
  });
});

describe("wejście z pominięciem domeny", () => {
  it("produkcja (własna domena): na razie tylko log; test na run.app: bez zmian; env ma pierwszeństwo", () => {
    vi.stubEnv("DIRECT_ACCESS", "");
    vi.stubEnv("APP_ORIGIN", "https://dailybrief.certisec.net");
    expect(directAccessMode()).toBe("log");
    vi.stubEnv("DIRECT_ACCESS", "block");
    expect(directAccessMode()).toBe("block");
    vi.stubEnv("DIRECT_ACCESS", "");
    vi.stubEnv("APP_ORIGIN", "https://brief-test-198038451096.europe-central2.run.app");
    expect(directAccessMode()).toBe("allow");
    vi.stubEnv("DIRECT_ACCESS", "block");
    expect(directAccessMode()).toBe("block");
  });

  it("Scheduler i Cloud Tasks są wyjęte spod sprawdzania", () => {
    expect(isInternalPath("/api/tick")).toBe(true);
    expect(isInternalPath("/api/internal/generate")).toBe(true);
    expect(isInternalPath("/api/briefs")).toBe(false);
  });
});
