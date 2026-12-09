import { describe, expect, it } from "vitest";
import { errorFields, log, sanitize, setLogSinkForTests } from "@/lib/log";

describe("logger", () => {
  it("odrzuca pola spoza listy, adresy e-mail i długie ciągi", () => {
    const out = sanitize({
      route: "/api/x",
      status: 200,
      subject: "Tajny temat",
      email: "owner@gmail.com",
      reason: "owner@gmail.com",
      errorCode: "ya29." + "x".repeat(120),
    });
    expect(out).toEqual({ route: "/api/x", status: 200 });
  });

  it("z błędu bierze tylko nazwę i kod, nigdy treść", () => {
    const err = Object.assign(new Error("Mail od owner@gmail.com: Faktura 123"), { code: 403 });
    expect(errorFields(err)).toEqual({ errorName: "Error", errorCode: "403" });
  });

  it("pisze JSON z severity", () => {
    const lines: string[] = [];
    setLogSinkForTests((l) => lines.push(l));
    log("INFO", "tick.ok", { status: 204, token: "sekret" });
    expect(JSON.parse(lines[0])).toEqual({ severity: "INFO", message: "tick.ok", status: 204 });
  });
});
