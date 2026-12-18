import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { MAX_COMMAND_CHARS, runCommand } from "@/lib/commands/run";
import { commandDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { quotaFor } from "@/lib/quota";
import { getHub } from "@/lib/store";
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
  /** Rozmowa z ekranu trybu jazdy: krótsze odpowiedzi i szybszy model. */
  drive: z.boolean().optional(),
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
  if (!(await quotaFor(getHub().global, g.uid).take("questions", 1))) return jsonError(429, "daily-limit");
  const started = Date.now();
  const cold = !served;
  served = true;
  const input = { sessionHash: g.hash, text: parsed.data.text, conversationId: parsed.data.conversationId, focus: parsed.data.focus, drive: parsed.data.drive === true, now: new Date() };
  const finish = (r: Awaited<ReturnType<typeof runCommand>>) => {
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
    return { ...r, timing: { ...t, cold } };
  };
  const fail = (err: unknown) => log("ERROR", "command.error", { durationMs: Date.now() - started, ...errorFields(err), ...apiReason(err) });

  // Strumień (NDJSON): tekst odpowiedzi kawałkami, a na końcu cały wynik. Lektor zaczyna od pierwszego zdania.
  if ((req.headers.get("accept") ?? "").includes("application/x-ndjson")) {
    const enc = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(ctrl) {
        const line = (o: unknown) => ctrl.enqueue(enc.encode(`${JSON.stringify(o)}\n`));
        try {
          const r = await runCommand(deps, { ...input, onText: (d) => line({ t: "text", d }) });
          line({ t: "done", r: finish(r) });
        } catch (err) {
          fail(err);
          line({ t: "error", status: 502 });
        }
        ctrl.close();
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" },
    });
  }

  try {
    const r = await runCommand(deps, input);
    return NextResponse.json(finish(r), { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    fail(err);
    return jsonError(502, "command-failed");
  }
}
