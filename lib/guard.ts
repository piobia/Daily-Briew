import { NextResponse, type NextRequest } from "next/server";
import { getConfig, type AppConfig } from "./config";
import { isSafeMethod, isSameOriginRequest, safeEqual } from "./security/origin";
import { loadSession, SESSION_COOKIE, touchSession } from "./session";
import { getStores } from "./store";
import type { SessionRecord, Stage, Stores } from "./store/types";

export type GuardOk = { ok: true; hash: string; session: SessionRecord; cfg: AppConfig; stores: Stores };
export type GuardFail = { ok: false; response: NextResponse };

export function jsonError(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers: { "Cache-Control": "private, no-store" } });
}

/**
 * Wspólna bramka dla endpointów API:
 * - sesja musi istnieć i być na jednym z dozwolonych etapów,
 * - żądania zmieniające stan muszą przejść kontrolę Origin i tokenu CSRF.
 */
export async function requireSession(
  req: NextRequest,
  opts: { stages: Stage[]; csrf?: boolean },
): Promise<GuardOk | GuardFail> {
  const cfg = getConfig();
  const stores = getStores();
  const loaded = await loadSession(stores.sessions, cfg, req.cookies.get(SESSION_COOKIE)?.value);
  if (!loaded) return { ok: false, response: jsonError(401, "unauthorized") };
  if (!opts.stages.includes(loaded.record.stage)) return { ok: false, response: jsonError(403, "forbidden") };

  if (!isSafeMethod(req.method) && opts.csrf !== false) {
    if (!isSameOriginRequest(req.headers, cfg.appOrigin)) return { ok: false, response: jsonError(403, "bad-origin") };
    if (!safeEqual(req.headers.get("x-csrf-token"), loaded.record.csrfToken)) {
      return { ok: false, response: jsonError(403, "bad-csrf") };
    }
  }
  await touchSession(stores.sessions, loaded.hash, loaded.record);
  return { ok: true, hash: loaded.hash, session: loaded.record, cfg, stores };
}
