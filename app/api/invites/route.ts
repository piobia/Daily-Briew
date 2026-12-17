import { NextResponse, type NextRequest } from "next/server";
import { dataDeps } from "@/lib/deps";
import { requireSession } from "@/lib/guard";
import { meetingsOverview } from "@/lib/meeting/overview";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Karta „Spotkania”: Organizuję i Zaproszenia. */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const r = await meetingsOverview(g.stores, dataDeps(g.cfg, g.stores), new Date());
  return NextResponse.json(r, { headers: { "Cache-Control": "private, no-store" } });
}
