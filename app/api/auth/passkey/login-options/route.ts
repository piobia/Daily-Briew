import { NextResponse, type NextRequest } from "next/server";
import { authenticationOptions, currentPasskeys } from "@/lib/auth/passkey";
import { jsonError, requireSession } from "@/lib/guard";

export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["google"], limit: "auth" });
  if (!g.ok) return g.response;
  if ((await currentPasskeys(g.stores, g.cfg)).length === 0) return jsonError(409, "no-passkey");
  const options = await authenticationOptions(g.stores, g.cfg, g.hash);
  return NextResponse.json(options, { headers: { "Cache-Control": "private, no-store" } });
}
