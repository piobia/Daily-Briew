import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { suggestFromMail } from "@/lib/commands/suggest";
import { dataDeps, suggestCall } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const body = z.object({ ref: z.string().regex(/^m\d{1,4}$/), conversationId: z.string().uuid() });

/** Przegląd maili: propozycje wpisów do kalendarza z pokazanego maila (oczekujące akcje). */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"], limit: "ai" });
  if (!g.ok) return g.response;
  const call = suggestCall(g.cfg);
  if (!call) return NextResponse.json({ actions: [] });
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  try {
    const r = await suggestFromMail({ stores: g.stores, data: dataDeps(g.cfg, g.stores), call }, { sessionHash: g.hash, ...parsed.data, now: new Date() });
    if (r.actions.length) log("INFO", "suggest.ok", { count: r.actions.length });
    return NextResponse.json(r, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    log("WARNING", "suggest.error", errorFields(err));
    return NextResponse.json({ actions: [] });
  }
}
