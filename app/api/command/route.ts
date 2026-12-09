import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { MAX_COMMAND_CHARS, runCommand } from "@/lib/commands/run";
import { commandDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 55;

const body = z.object({
  text: z.string().trim().min(1).max(MAX_COMMAND_CHARS),
  conversationId: z.string().uuid().nullish(),
});

/** Komenda (tekst albo transkrypcja). Model może tylko proponować akcje; nic tu nie jest zapisywane w Google. */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const deps = commandDeps(g.cfg, g.stores);
  if (!deps) return jsonError(409, "model-not-configured");
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const started = Date.now();
  try {
    const r = await runCommand(deps, { sessionHash: g.hash, text: parsed.data.text, conversationId: parsed.data.conversationId, now: new Date() });
    log("INFO", "command.done", { count: r.actions.length, stage: String(r.steps), durationMs: Date.now() - started });
    return NextResponse.json(r, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    log("ERROR", "command.error", { durationMs: Date.now() - started, ...errorFields(err) });
    return jsonError(502, "command-failed");
  }
}
