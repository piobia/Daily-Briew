import { NextResponse, type NextRequest } from "next/server";
import { finishMicrosoftConnect } from "@/lib/accounts/microsoft-connect";
import { getConfig } from "@/lib/config";
import { kmsForUser } from "@/lib/crypto";
import { oauthClientsFor } from "@/lib/deps";
import { ipLimited, storesForSession } from "@/lib/guard";
import { simplePage } from "@/lib/http";
import { errorFields, log } from "@/lib/log";
import { isSameOriginRequest } from "@/lib/security/origin";
import { loadSession, SESSION_COOKIE } from "@/lib/session";
import { getHub } from "@/lib/store";

export const dynamic = "force-dynamic";

/** Etap 4: koniec podłączania konta Microsoft. Ochrona jak w /api/auth/finish: Origin + `state` z sesji. */
export async function POST(req: NextRequest) {
  const limited = await ipLimited(req);
  if (limited) return limited;
  const cfg = getConfig();
  const hub = getHub();
  if (!isSameOriginRequest(req.headers, cfg.appOrigin)) {
    log("WARNING", "account.connect.bad-origin");
    return simplePage(403, "Brak dostępu", "<p>Nieprawidłowe żądanie.</p>");
  }
  const back = (q: string) => NextResponse.redirect(`${cfg.appOrigin}/konta?wynik=${q}`, 303);
  const ms = oauthClientsFor(cfg).microsoft;
  const loaded = await loadSession(hub.global.sessions, cfg, req.cookies.get(SESSION_COOKIE)?.value);
  if (!loaded) return NextResponse.redirect(`${cfg.appOrigin}/login?blad=sesja`, 303);
  if (!ms) return back("blad");
  const form = await req.formData();
  try {
    const scoped = await storesForSession(hub, cfg, loaded.hash, loaded.record);
    if (!scoped) return back("blad");
    const r = await finishMicrosoftConnect(
      { stores: scoped.stores, cfg, ms, kms: kmsForUser(scoped.uid) },
      {
        hash: loaded.hash,
        session: loaded.record,
        code: form.get("code")?.toString() || null,
        state: form.get("state")?.toString() || null,
        error: form.get("error")?.toString() || null,
      },
    );
    if (r.kind === "ok") {
      log("INFO", "account.connect.ok", { count: r.missing.length, reason: "microsoft" });
      return back(r.missing.length ? "brak-uprawnien" : "polaczono");
    }
    log("WARNING", "account.connect.invalid", { reason: r.reason });
    return back(r.reason === "denied" ? "przerwano" : "blad");
  } catch (err) {
    log("ERROR", "account.connect.error", errorFields(err));
    return back("blad");
  }
}
