import { NextResponse, type NextRequest } from "next/server";
import { getConfig } from "@/lib/config";
import { briefEnqueue, dataDeps, generateDeps, pushSender } from "@/lib/deps";
import { errorFields, log } from "@/lib/log";
import { runExtras } from "@/lib/schedule/extras";
import { runTick } from "@/lib/schedule/tick";
import { checkServiceToken } from "@/lib/security/oidc";
import { getStores } from "@/lib/store";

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
  const stores = getStores();
  try {
    const now = new Date();
    const r = await runTick({ stores, enqueue: briefEnqueue(cfg), generate: () => generateDeps(cfg, stores), now });
    // Przypomnienia osobno: ich błąd nie może zatrzymać briefów (runExtras łapie własne błędy).
    const extras = await runExtras({ stores, data: dataDeps(cfg, stores), push: pushSender(cfg), now });
    log("INFO", "tick.ok", { count: r.due });
    return NextResponse.json({ ...r, ...extras });
  } catch (err) {
    log("ERROR", "tick.error", errorFields(err));
    return NextResponse.json({ error: "tick-failed" }, { status: 500 });
  }
}
