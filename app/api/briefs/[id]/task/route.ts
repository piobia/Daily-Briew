import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { proposeTask } from "@/lib/brief/task";
import { dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const body = z.object({ ref: z.string().regex(/^m\d{1,4}$/) });

/** „Do kalendarza” przy zadaniu z maila: tworzy propozycję; zapis dopiero po /api/actions/{id}/confirm. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const g = await requireSession(req, { stages: ["full"], limit: "ai" });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return jsonError(404, "not-found");
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const now = new Date();
  const brief = await g.stores.briefs.get(id);
  if (!brief || brief.expireAt <= now || brief.status !== "done") return jsonError(404, "not-found");
  try {
    const r = await proposeTask({ stores: g.stores, data: dataDeps(g.cfg, g.stores) }, { sessionHash: g.hash, brief, ref: parsed.data.ref, now });
    return NextResponse.json(r, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    log("ERROR", "task.error", errorFields(err));
    return jsonError(502, "task-failed");
  }
}
