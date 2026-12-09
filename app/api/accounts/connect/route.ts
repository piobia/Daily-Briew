import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { startConnect } from "@/lib/accounts/connect";
import { jsonError, requireSession } from "@/lib/guard";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";

const body = z.object({ loginHint: z.string().email().max(200).optional() }).strict();

export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const parsed = body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return jsonError(400, "bad-request");
  const url = await startConnect(g.stores.sessions, g.cfg, g.hash, parsed.data.loginHint);
  log("INFO", "account.connect.start");
  return NextResponse.json({ url });
}
