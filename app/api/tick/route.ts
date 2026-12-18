import { NextResponse, type NextRequest } from "next/server";
import { getConfig } from "@/lib/config";
import { briefEnqueue, dataDeps, extractCall, generateDeps, pushSender } from "@/lib/deps";
import { runHourlyMailEvents } from "@/lib/meeting/mail-events";
import { errorFields, log } from "@/lib/log";
import { runExtras } from "@/lib/schedule/extras";
import { runTick } from "@/lib/schedule/tick";
import { checkServiceToken } from "@/lib/security/oidc";
import { getHub } from "@/lib/store";
import { NoUserSpaceError } from "@/lib/store/hub";
import { isActive } from "@/lib/registration";
import { ensureOwner } from "@/lib/users";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Wołane co 5 minut przez Cloud Scheduler z tokenem OIDC konta brief-invoker. */
export async function POST(req: NextRequest) {
  const cfg = getConfig();
  const status = await checkServiceToken(req.headers.get("authorization"), {
    audience: cfg.tickAudience,
    email: cfg.invokerEmail,
  });
  if (status !== 200) {
    log("WARNING", "tick.rejected", { status });
    return NextResponse.json({ error: status === 401 ? "unauthorized" : "forbidden" }, { status });
  }
  const hub = getHub();
  const now = new Date();
  const total = { users: 0, due: 0, queued: 0, inline: 0, followUps: 0, meetings: 0, reminders: 0, mailEvents: 0, failed: 0 };
  const extract = extractCall(cfg);
  try {
    await ensureOwner(hub.global, cfg);
    const users = await hub.global.users.list();
    // Każdy użytkownik osobno, z własnymi magazynami: błąd jednego nie zatrzymuje pozostałych.
    for (const user of users) {
      // Konta zablokowane i niepotwierdzone: bez briefów, przypomnień i przeglądu maili.
      if (!isActive(user)) continue;
      let stores;
      try {
        stores = await hub.forUser(user.id);
      } catch (err) {
        if (err instanceof NoUserSpaceError) continue; // stary układ danych: tylko właściciel
        throw err;
      }
      total.users++;
      try {
        const r = await runTick({ stores, uid: user.id, enqueue: briefEnqueue(cfg), generate: () => generateDeps(cfg, stores), now });
        // Przypomnienia osobno: ich błąd nie może zatrzymać briefów (runExtras łapie własne błędy).
        const extras = await runExtras({ stores, data: dataDeps(cfg, stores), push: pushSender(cfg), now });
        total.due += r.due;
        total.queued += r.queued;
        total.inline += r.inline;
        total.followUps += extras.followUps;
        total.meetings += extras.meetings;
        total.reminders += extras.reminders;
        // Wydarzenia z maili: raz na godzinę; błąd nie zatrzymuje briefów ani przypomnień.
        if (extract) {
          const found = await runHourlyMailEvents({ stores, data: dataDeps(cfg, stores), call: extract, now }).catch((err) => {
            log("ERROR", "mail-events.error", errorFields(err));
            return null;
          });
          total.mailEvents += found?.found ?? 0;
        }
      } catch (err) {
        total.failed++;
        log("ERROR", "tick.user-error", errorFields(err));
      }
    }
    log("INFO", "tick.ok", { count: total.due });
    return NextResponse.json(total, { status: total.failed && total.failed === total.users ? 500 : 200 });
  } catch (err) {
    log("ERROR", "tick.error", errorFields(err));
    return NextResponse.json({ error: "tick-failed" }, { status: 500 });
  }
}
