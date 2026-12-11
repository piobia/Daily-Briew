import { NextResponse, type NextRequest } from "next/server";
import { jsonError, requireSession } from "@/lib/guard";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** Usunięcie z listy (w każdym stanie): link przestaje działać. Wpisu w kalendarzu nie rusza. */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  if (!/^[a-f0-9]{64}$/.test(id)) return jsonError(400, "bad-request");
  await g.stores.meetings.delete(id);
  return NextResponse.json({ ok: true });
}
