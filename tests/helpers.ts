import { NextRequest } from "next/server";
import { parseConfig, setConfigForTests, type AppConfig } from "@/lib/config";
import { setStoresForTests } from "@/lib/store";
import { memoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";

export const ORIGIN = "https://dailybriew.example.pl";

export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return parseConfig({
    APP_ORIGIN: ORIGIN,
    ALLOWED_EMAILS: "owner@gmail.com, Biuro@Firma.net",
    GOOGLE_CLIENT_ID: "test-client-id.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "secret",
    TICK_AUDIENCE: "https://brief-xyz.a.run.app",
    INVOKER_SA_EMAIL: "brief-invoker@proj.iam.gserviceaccount.com",
    STORE: "memory",
    NODE_ENV: "test",
    ...overrides,
  });
}

/** Ustawia konfigurację i magazyn w pamięci dla kodu, który woła getConfig()/getStores(). */
export function useTestEnv(): { cfg: AppConfig; stores: Stores } {
  const cfg = testConfig();
  const stores = memoryStores();
  setConfigForTests(cfg);
  setStoresForTests(stores);
  return { cfg, stores };
}

export function request(
  path: string,
  init: { method?: string; cookie?: string; headers?: Record<string, string>; body?: BodyInit } = {},
) {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set("cookie", `__session=${init.cookie}`);
  return new NextRequest(`${ORIGIN}${path}`, { method: init.method ?? "GET", headers, body: init.body });
}

/** Pełna sesja (Google + passkey) do testów endpointów. */
export async function fullSession(stores: Stores, cfg: AppConfig) {
  const { createSession } = await import("@/lib/session");
  const s = await createSession(stores.sessions, cfg, { stage: "full", email: "owner@gmail.com" });
  return { cookie: s.id, hash: s.hash, csrf: s.record.csrfToken };
}

/** Żądanie API z pełną sesją, poprawnym Origin i tokenem CSRF. */
export function apiRequest(path: string, s: { cookie: string; csrf: string }, method = "GET", body?: unknown) {
  return request(path, {
    method,
    cookie: s.cookie,
    headers: { origin: ORIGIN, "sec-fetch-site": "same-origin", "x-csrf-token": s.csrf, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
