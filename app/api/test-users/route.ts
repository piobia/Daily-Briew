import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { jsonError, requireSession } from "@/lib/guard";
import { log } from "@/lib/log";
import { getHub } from "@/lib/store";
import { addTestUser, listTestUsers, OWNER_ID } from "@/lib/users";

export const dynamic = "force-dynamic";
const body = z.object({ email: z.string().trim().min(3).max(200) });

/** Osoby testowe: tylko wersja testowa i tylko właściciel aplikacji. */
async function guard(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g;
  if (g.cfg.appEnv !== "test" || g.uid !== OWNER_ID) return { ok: false as const, response: jsonError(404, "not-found") };
  return g;
}

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (!g.ok) return g.response;
  const users = await listTestUsers(getHub().global);
  return NextResponse.json({ users: users.map((u) => ({ email: u.emails[0] ?? "" })) }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (!g.ok) return g.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const r = await addTestUser(getHub().global, g.cfg, parsed.data.email);
  if ("error" in r) return NextResponse.json({ note: r.error });
  log("INFO", "test-user.added");
  return NextResponse.json({ note: null });
}
