import { describe, expect, it } from "vitest";
import { checkServiceToken, type ServiceTokenVerifier } from "@/lib/security/oidc";

const expected = { audience: "https://brief-xyz.a.run.app", email: "brief-invoker@proj.iam.gserviceaccount.com" };
const ok: ServiceTokenVerifier = async () => ({ email: expected.email, email_verified: true });

describe("/api/tick przyjmuje tylko token OIDC Schedulera", () => {
  it("brak nagłówka: 401", async () => {
    expect(await checkServiceToken(null, expected, ok)).toBe(401);
  });
  it("nieprawidłowy podpis lub audience: 401", async () => {
    const bad: ServiceTokenVerifier = async () => {
      throw new Error("Wrong recipient");
    };
    expect(await checkServiceToken("Bearer t", expected, bad)).toBe(401);
  });
  it("token innego konta serwisowego: 403", async () => {
    const other: ServiceTokenVerifier = async () => ({ email: "inne@proj.iam.gserviceaccount.com", email_verified: true });
    expect(await checkServiceToken("Bearer t", expected, other)).toBe(403);
  });
  it("brak konfiguracji: 403 (zamknięte domyślnie)", async () => {
    expect(await checkServiceToken("Bearer t", { audience: "", email: "" }, ok)).toBe(403);
  });
  it("poprawny token: 200", async () => {
    expect(await checkServiceToken("Bearer t", expected, ok)).toBe(200);
  });
});
