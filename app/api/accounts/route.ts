import { NextResponse, type NextRequest } from "next/server";
import { accountView } from "@/lib/accounts/view";
import { requireSession } from "@/lib/guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const accounts = await g.stores.accounts.list();
  // microsoft: czy podłączanie kont Outlook jest skonfigurowane (etap 4).
  return NextResponse.json({ accounts: accounts.map(accountView), microsoft: g.cfg.microsoft !== null });
}
