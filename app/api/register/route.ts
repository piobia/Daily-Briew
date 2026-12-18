import { NextResponse, type NextRequest } from "next/server";
import { getConfig } from "@/lib/config";
import { pushSender } from "@/lib/deps";
import { jsonError } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { sendToAll } from "@/lib/push";
import { requestSchema, submitRequest } from "@/lib/registration";
import { clientIp } from "@/lib/security/client-ip";
import { isSameOriginRequest } from "@/lib/security/origin";
import { hitLimit, ipKey, tooMany } from "@/lib/security/ratelimit";
import { turnstileCheck } from "@/lib/security/turnstile";
import { getHub } from "@/lib/store";
import { OWNER_ID } from "@/lib/users";

export const dynamic = "force-dynamic";

/**
 * Wniosek o konto z formularza (bez logowania). Kolejno: Origin, limit po IP (awaria licznika = odmowa),
 * Turnstile po stronie serwera, dopiero potem zapis. Właściciel dostaje powiadomienie na telefon.
 */
export async function POST(req: NextRequest) {
  const cfg = getConfig();
  if (!isSameOriginRequest(req.headers, cfg.appOrigin)) return jsonError(403, "bad-origin");
  const hub = getHub();
  const l = await hitLimit(hub.global, "register", ipKey(req), new Date(), { failClosed: true });
  if (!l.ok) return tooMany(l.retryAfterSec, jsonError);
  const parsed = requestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const check = turnstileCheck(cfg);
  if (!check) return jsonError(503, "registration-unavailable");
  if (!(await check(parsed.data.turnstile, clientIp(req.headers)))) return jsonError(400, "turnstile");
  try {
    const r = await submitRequest(hub.global, cfg, parsed.data);
    if (r.created) {
      log("INFO", "registration.request");
      const send = pushSender(cfg);
      if (send) {
        const owner = await hub.forUser(OWNER_ID);
        await sendToAll(owner.push, send, {
          title: "Nowy wniosek o konto",
          body: "Ktoś prosi o konto w Daily Brief. Sprawdź w Ustawieniach → Użytkownicy.",
          url: "/ustawienia/uzytkownicy",
          tag: "registration",
          actions: false,
        }).catch((err) => log("WARNING", "registration.push-failed", errorFields(err)));
      }
    }
    return NextResponse.json({ result: r.result });
  } catch (err) {
    log("ERROR", "registration.error", errorFields(err));
    return jsonError(500, "registration-error");
  }
}
