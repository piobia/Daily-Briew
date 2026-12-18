import { NextResponse, type NextRequest } from "next/server";
import { dataDeps } from "@/lib/deps";
import { requireSession } from "@/lib/guard";
import { findWaiting } from "@/lib/schedule/extras";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Ważne maile, na które nie odpowiedziałeś od kilku dni (strona /czeka). */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const [settings, accounts] = await Promise.all([
    g.stores.settings.get(),
    g.stores.accounts.list(),
  ]);
  const r = await findWaiting(
    { stores: g.stores, data: dataDeps(g.cfg, g.stores) },
    new Date(),
  );
  return NextResponse.json(
    {
      days: settings.extras.followUp.days,
      accounts: accounts.map((a) => ({
        id: a.id,
        label: a.label,
        color: a.color,
        email: a.email,
        provider: a.provider ?? "google",
      })),
      ...r,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
