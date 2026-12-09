import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { jsonError, requireSession } from "@/lib/guard";
import { MAX_SLOTS, slotBody } from "@/lib/schedule/validate";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  return NextResponse.json({ slots: await g.stores.slots.list() });
}

export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const parsed = slotBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  if ((await g.stores.slots.list()).length >= MAX_SLOTS) return jsonError(400, "too-many-slots");
  const slot = { id: randomBytes(6).toString("base64url").replace(/[-_]/g, "x"), ...parsed.data, createdAt: new Date() };
  await g.stores.slots.put(slot);
  return NextResponse.json({ slot }, { status: 201 });
}
