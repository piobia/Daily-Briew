import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/guard";
import { archiveDone } from "@/lib/notes";

export const dynamic = "force-dynamic";

/** „Archiwizuj zrobione”: odhaczone notatki znikają z listy do archiwum. */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const count = await archiveDone(g.stores, new Date());
  return NextResponse.json({ count });
}
