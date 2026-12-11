import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { MAX_COMMAND_CHARS, runCommand } from "@/lib/commands/run";
import { commandDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 55;

/** Pierwsza komenda w tym procesie serwera = zimny start (do pomiaru opóźnień). */
let served = false;

const body = z.object({
  text: z.string().trim().min(1).max(MAX_COMMAND_CHARS),
  conversationId: z.string().uuid().nullish(),
  /** Wydarzenie otwarte w zakładce „Kalendarz” (odnośnik e…). */
  focus: z.string().regex(/^e\d{1,4}$/).nullish(),
});

/**
 * Przy 400 z API Claude logujemy tylko kształt błędu (np. „messages.3.content: …”), bez treści.
 * Cudzysłowy i wszystko po nich obcinamy, bo tam mogłaby trafić treść wiadomości.
 */
function apiReason(err: unknown): { reason?: string } {
  const e = err as { status?: unknown; error?: { error?: { message?: unknown } } };
  const msg = e?.status === 400 ? e.error?.error?.message : undefined;
  if (typeof msg !== "string") return {};
  return { reason: msg.split(/["'„“`]/)[0].slice(0, 80) };
}

/** Komenda (tekst albo transkrypcja). Model może tylko proponować akcje; nic tu nie jest zapisywane w Google. */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"], limit: "ai" });
  if (!g.ok) return g.response;
  const deps = commandDeps(g.cfg, g.stores);
  if (!deps) return jsonError(409, "model-not-configured");
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const started = Date.now();
  const cold = !served;
  served = true;
  try {
    const r = await runCommand(deps, { sessionHash: g.hash, text: parsed.data.text, conversationId: parsed.data.conversationId, focus: parsed.data.focus, now: new Date() });
    const t = r.timing;
    log("INFO", "command.done", {
      count: r.actions.length,
      stage: String(r.steps),
      durationMs: Date.now() - started,
      prepMs: t.prepMs,
      modelMs: t.modelMs.join(","),
      toolsMs: t.toolsMs,
      saveMs: t.saveMs,
      model: t.model,
      cold,
    });
    return NextResponse.json({ ...r, timing: { ...t, cold } }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    log("ERROR", "command.error", { durationMs: Date.now() - started, ...errorFields(err), ...apiReason(err) });
    return jsonError(502, "command-failed");
  }
}
