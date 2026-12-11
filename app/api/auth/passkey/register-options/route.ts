import { NextResponse, type NextRequest } from "next/server";
import { canRegister, registrationOptions } from "@/lib/auth/passkey";
import { jsonError, requireSession } from "@/lib/guard";

export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["google", "full"] });
  if (!g.ok) return g.response;
  if (!(await canRegister(g.stores, g.cfg, g.session))) return jsonError(403, "passkey-exists");
  const options = await registrationOptions(g.stores, g.cfg, g.hash, g.session);
  return NextResponse.json(options, { headers: { "Cache-Control": "private, no-store" } });
}
