import { NextResponse, type NextRequest } from "next/server";
import { pushSender } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { sendToAll } from "@/lib/push";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"], limit: "generate" });
  if (!g.ok) return g.response;
  const send = pushSender(g.cfg);
  if (!send) return jsonError(409, "push-not-configured");
  const r = await sendToAll(g.stores.push, send, { title: "Briefly", body: "Powiadomienia działają.", url: "/", tag: "test", actions: false });
  return NextResponse.json(r);
}
