import { NextResponse, type NextRequest } from "next/server";
import { createRun, manualRunId, runGeneration } from "@/lib/brief/generate";
import { briefEnqueue, generateDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { quotaFor } from "@/lib/quota";
import { getHub } from "@/lib/store";
import { errorFields, log } from "@/lib/log";
import { QueueUnavailableError } from "@/lib/tasks";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * „Brief teraz”: tworzy przebieg i kolejkuje go w Cloud Tasks (202 + briefId).
 * Bez kolejki (praca lokalna albo kolejka niedostępna) generuje w tym samym żądaniu.
 */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"], limit: "generate" });
  if (!g.ok) return g.response;
  if (!(await quotaFor(getHub().global, g.uid).check("briefs"))) return jsonError(429, "daily-limit");
  const now = new Date();
  const run = await createRun(g.stores, { runId: manualRunId(now), trigger: "manual", now });
  if (!run.created) return NextResponse.json({ briefId: run.briefId, queued: true, duplicate: true }, { status: 202 });

  const enqueue = briefEnqueue(g.cfg);
  if (enqueue) {
    try {
      await enqueue({ runId: run.runId, uid: g.uid! });
      log("INFO", "brief.queued", { runId: run.runId, briefId: run.briefId });
      return NextResponse.json({ briefId: run.briefId, queued: true }, { status: 202 });
    } catch (err) {
      log("WARNING", "brief.queue-unavailable", { runId: run.runId, ...errorFields(err) });
      if (!(err instanceof QueueUnavailableError)) {
        await g.stores.runs.update(run.runId, { status: "failed", error: "queue-error", updatedAt: new Date() });
        await g.stores.briefs.update(run.briefId, { status: "failed", error: "queue-error" });
        return jsonError(502, "queue-error");
      }
    }
  }
  try {
    await runGeneration(generateDeps(g.cfg, g.stores), run.runId);
  } catch (err) {
    log("ERROR", "brief.inline-error", { runId: run.runId, ...errorFields(err) });
  }
  return NextResponse.json({ briefId: run.briefId, queued: false });
}
