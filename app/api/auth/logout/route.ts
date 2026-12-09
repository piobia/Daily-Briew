import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/guard";
import { withClearedCookie } from "@/lib/http";

export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["google", "full"] });
  if (!g.ok) return g.response;
  await g.stores.sessions.delete(g.hash);
  return withClearedCookie(NextResponse.json({ ok: true }), g.cfg);
}
