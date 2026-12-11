import { NextResponse, type NextRequest } from "next/server";
import { currentPasskeys } from "@/lib/auth/passkey";
import { requireSession } from "@/lib/guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["google", "full"] });
  if (!g.ok) return g.response;
  const passkeys = await currentPasskeys(g.stores, g.cfg);
  return NextResponse.json(
    {
      stage: g.session.stage,
      email: g.session.email,
      csrfToken: g.session.csrfToken,
      hasPasskey: passkeys.length > 0,
      passkeyCount: passkeys.length,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
