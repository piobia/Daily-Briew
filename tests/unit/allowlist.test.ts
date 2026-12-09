import { describe, expect, it } from "vitest";
import { isAllowed } from "@/lib/auth/allowlist";
import { parseAllowlist } from "@/lib/config";

describe("allowlista", () => {
  const list = parseAllowlist("owner@gmail.com, Biuro@Firma.net;  ");

  it("parsuje listę i normalizuje wielkość liter", () => {
    expect(list).toEqual(["owner@gmail.com", "biuro@firma.net"]);
  });

  it("wpuszcza adresy z listy niezależnie od wielkości liter", () => {
    expect(isAllowed("OWNER@gmail.com", list)).toBe(true);
    expect(isAllowed("biuro@firma.net", list)).toBe(true);
  });

  it("odrzuca każdy inny adres i brak adresu", () => {
    expect(isAllowed("intruz@gmail.com", list)).toBe(false);
    expect(isAllowed("owner@gmail.com.evil.com", list)).toBe(false);
    expect(isAllowed("", list)).toBe(false);
    expect(isAllowed(undefined, list)).toBe(false);
  });
});
