import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { firestoreDatabaseId } from "@/lib/store/firestore";
import { testConfig } from "../helpers";

describe("środowisko testowe", () => {
  it("domyślnie produkcja i baza domyślna", () => {
    expect(testConfig().appEnv).toBe("production");
    expect(firestoreDatabaseId({})).toBe("(default)");
    expect(firestoreDatabaseId({ FIRESTORE_DATABASE: "  " })).toBe("(default)");
  });

  it("APP_ENV=test i baza „test”", () => {
    expect(testConfig({ APP_ENV: "test" }).appEnv).toBe("test");
    expect(firestoreDatabaseId({ FIRESTORE_DATABASE: "test" })).toBe("test");
    expect(firestoreDatabaseId({ FIRESTORE_DATABASE: "(default)" })).toBe("(default)");
  });

  it("błędna nazwa bazy zatrzymuje start zamiast trafić do produkcji", () => {
    expect(() => firestoreDatabaseId({ FIRESTORE_DATABASE: "Test DB" })).toThrow();
    expect(() => firestoreDatabaseId({ FIRESTORE_DATABASE: "t" })).toThrow();
  });

  it("nieznane APP_ENV jest odrzucane", () => {
    expect(() => testConfig({ APP_ENV: "staging" })).toThrow();
  });

  it("test nie może wdrażać przez pulę tożsamości produkcji", () => {
    const tf = readFileSync("infra/test-env.tf", "utf8");
    expect(tf).toContain('workload_identity_pool_id = "github-test"');
    // Konto testu: tylko baza „test” i baza kluczy testu, nigdy produkcyjna (default) ani „keys”.
    expect(tf).toContain(
      'expression = "resource.name == \\"projects/${var.project_id}/databases/test\\" || resource.name == \\"projects/${var.project_id}/databases/keys-test\\""',
    );
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    expect(ci).toContain("vars.GCP_TEST_WIF_PROVIDER");
    expect(ci).toMatch(/gcloud run deploy brief-test/);
  });
});
