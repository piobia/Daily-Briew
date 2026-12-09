import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/guard";

export const dynamic = "force-dynamic";

/** Publiczny klucz VAPID do subskrypcji w przeglądarce (null = powiadomienia jeszcze nieskonfigurowane). */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  return NextResponse.json({ publicKey: g.cfg.vapid?.publicKey ?? null });
}
