import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { jsonError, requireSession } from "@/lib/guard";
import { log } from "@/lib/log";
import type { TimingRecord } from "@/lib/store/types";

export const dynamic = "force-dynamic";

/** Trzymamy tylko ostatnie pomiary. */
const MAX_TIMINGS = 30;

const ms = z.number().int().min(0).max(600_000).nullable();
const body = z.object({
  sttMode: z.enum(["local", "server", "typed"]),
  sttMs: ms,
  requestMs: ms,
  prepMs: ms,
  modelMs: z.array(z.number().int().min(0).max(600_000)).max(10),
  toolsMs: ms,
  saveMs: ms,
  ttsMs: ms,
  totalMs: ms,
  cold: z.boolean(),
  model: z.string().regex(/^[a-z0-9.\-]{1,60}$/),
  steps: z.number().int().min(0).max(20),
});

/** Ostatnie pomiary czasu odpowiedzi asystenta, od najnowszego. */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const items = (await g.stores.timings.list())
    .reverse()
    .map((t) => ({ ...t, createdAt: t.createdAt.toISOString() }));
  return NextResponse.json({ items }, { headers: { "Cache-Control": "private, no-store" } });
}

/** Pomiar jednej odpowiedzi z telefonu albo laptopa (same liczby, bez treści). */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const rec: TimingRecord = { id: randomUUID(), createdAt: new Date(), ...parsed.data };
  await g.stores.timings.put(rec);
  const all = await g.stores.timings.list();
  await Promise.all(all.slice(0, Math.max(0, all.length - MAX_TIMINGS)).map((t) => g.stores.timings.delete(t.id)));
  log("INFO", "assistant.timing", { stage: rec.sttMode, durationMs: rec.totalMs ?? undefined, count: rec.steps, cold: rec.cold, model: rec.model });
  return NextResponse.json({ ok: true });
}
