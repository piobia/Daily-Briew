import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/guard";
import { listMailEvents } from "@/lib/meeting/mail-events";

export const dynamic = "force-dynamic";

/** Sekcja „Z maili” w Zaproszeniach: propozycje czekające na decyzję i konta do wyboru kalendarza. */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const [items, accounts] = await Promise.all([listMailEvents(g.stores, new Date()), g.stores.accounts.list()]);
  return NextResponse.json(
    { items, accounts: accounts.filter((a) => a.status === "ok").map((a) => ({ id: a.id, label: a.label, color: a.color })) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
