import { NextResponse, type NextRequest } from "next/server";
import { translateBrief, TranslateError } from "@/lib/brief/translate";
import type { BriefEnglish } from "@/lib/brief/types";
import { translateCall } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 55;

/** „Przetłumacz”: angielska wersja tekstu briefu. Nagranie EN zamawia potem przeglądarka (POST …/audio?lang=en). */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const g = await requireSession(req, { stages: ["full"], limit: "ai" });
  if (!g.ok) return g.response;
  const call = translateCall(g.cfg);
  if (!call) return jsonError(409, "model-not-configured");
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return jsonError(404, "not-found");
  const b = await g.stores.briefs.get(id);
  if (!b || b.expireAt <= new Date() || b.status !== "done" || !b.content || !b.script) return jsonError(404, "not-found");
  if (b.en?.status === "ready") return NextResponse.json({ en: b.en });
  if (b.en?.status === "pending" && Date.now() - new Date(b.en.updatedAt).getTime() < 90_000) return jsonError(409, "translate-pending");
  const pending: BriefEnglish = { status: "pending", content: null, script: null, audio: null, error: null, updatedAt: new Date() };
  await g.stores.briefs.update(id, { en: pending });
  const started = Date.now();
  try {
    const settings = await g.stores.settings.get();
    const t = await translateBrief(call, settings.model, b);
    const en: BriefEnglish = { ...pending, ...t, status: "ready", updatedAt: new Date() };
    await g.stores.briefs.update(id, { en });
    log("INFO", "translate.done", { briefId: id, durationMs: Date.now() - started });
    return NextResponse.json({ en });
  } catch (err) {
    const reason = err instanceof TranslateError ? err.message : "api-error";
    await g.stores.briefs.update(id, { en: { ...pending, status: "failed", error: reason, updatedAt: new Date() } });
    log("WARNING", "translate.failed", { briefId: id, reason, durationMs: Date.now() - started, ...errorFields(err) });
    return jsonError(502, "translate-failed");
  }
}
