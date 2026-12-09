import { NextResponse, type NextRequest } from "next/server";
import { jsonError, requireSession } from "@/lib/guard";
import { slotBody } from "@/lib/schedule/validate";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  const cur = await g.stores.slots.get(id);
  if (!cur) return jsonError(404, "not-found");
  const parsed = slotBody.partial().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const slot = { ...cur, ...parsed.data };
  await g.stores.slots.put(slot);
  return NextResponse.json({ slot });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  await g.stores.slots.delete(id);
  return NextResponse.json({ ok: true });
}
