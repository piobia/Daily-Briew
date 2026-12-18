import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { runGeneration } from "@/lib/brief/generate";
import { getConfig } from "@/lib/config";
import { generateDeps } from "@/lib/deps";
import { errorFields, log } from "@/lib/log";
import { checkServiceToken } from "@/lib/security/oidc";
import { getHub } from "@/lib/store";
import { NoUserSpaceError } from "@/lib/store/hub";
import { isActive } from "@/lib/registration";
import { ensureOwner } from "@/lib/users";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// uid: właściciel przebiegu. Zadania sprzed zmiany go nie mają: należą wtedy do właściciela aplikacji.
const body = z.object({ runId: z.string().regex(/^[A-Za-z0-9_-]{1,120}$/), uid: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional() }).strict();

/**
 * Wołane przez Cloud Tasks bezpośrednio na run.app z tokenem OIDC konta brief-invoker.
 * Kod 5xx oznacza dla kolejki „spróbuj ponownie”, 2xx kończy zadanie.
 */
export async function POST(req: NextRequest) {
  const cfg = getConfig();
  const status = await checkServiceToken(req.headers.get("authorization"), { audience: cfg.tickAudience, email: cfg.invokerEmail });
  if (status !== 200) {
    log("WARNING", "generate.rejected", { status });
    return NextResponse.json({ error: status === 401 ? "unauthorized" : "forbidden" }, { status });
  }
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "bad-request" }, { status: 400 });
  const hub = getHub();
  let stores;
  try {
    const uid = parsed.data.uid ?? (await ensureOwner(hub.global, cfg)).id;
    if (!isActive(await hub.global.users.get(uid))) throw new NoUserSpaceError();
    stores = await hub.forUser(uid);
  } catch (err) {
    if (err instanceof NoUserSpaceError) {
      log("WARNING", "generate.no-user", { runId: parsed.data.runId });
      return NextResponse.json({ result: "skipped" }, { status: 200 });
    }
    log("ERROR", "generate.retry", { runId: parsed.data.runId, ...errorFields(err) });
    return NextResponse.json({ error: "retry" }, { status: 500 });
  }
  try {
    const result = await runGeneration(generateDeps(cfg, stores), parsed.data.runId);
    // „busy”: inna próba trzyma dzierżawę; 503 każe kolejce ponowić później.
    return NextResponse.json({ result }, { status: result === "busy" ? 503 : 200 });
  } catch (err) {
    log("ERROR", "generate.retry", { runId: parsed.data.runId, ...errorFields(err) });
    return NextResponse.json({ error: "retry" }, { status: 500 });
  }
}
