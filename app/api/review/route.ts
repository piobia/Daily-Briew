import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { reviewStep } from "@/lib/commands/review";
import { dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { PROVIDER_ID_RE } from "@/lib/providers/types";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const body = z.object({
  action: z.enum(["next", "trash"]),
  ref: z.string().regex(/^m\d{1,4}$/).optional(),
  thread: z.object({ accountId: z.string().min(1).max(100), threadId: z.string().regex(PROVIDER_ID_RE) }).optional(),
  conversationId: z.string().uuid().nullish(),
});

/** Przyciski karty przeglądu maili („Zostaw” = następny, „Do kosza” = propozycja do potwierdzenia). */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success || (parsed.data.action === "trash" && !parsed.data.ref && !parsed.data.thread)) return jsonError(400, "bad-request");
  try {
    const r = await reviewStep({ stores: g.stores, data: dataDeps(g.cfg, g.stores) }, { sessionHash: g.hash, ...parsed.data, now: new Date() });
    return NextResponse.json(r, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    log("ERROR", "review.error", errorFields(err));
    return jsonError(502, "review-failed");
  }
}
