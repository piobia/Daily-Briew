import { NextResponse, type NextRequest } from "next/server";
import { dataDeps, extractCall } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { scanMailEvents } from "@/lib/meeting/mail-events";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** „Sprawdź teraz”: od razu przegląda nowe maile (te same zasady co sprawdzanie co godzinę). */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"], limit: "generate" });
  if (!g.ok) return g.response;
  const call = extractCall(g.cfg);
  if (!call) return jsonError(503, "no-model");
  try {
    const r = await scanMailEvents({ stores: g.stores, data: dataDeps(g.cfg, g.stores), call, now: new Date() });
    return NextResponse.json(r);
  } catch (err) {
    log("ERROR", "mail-events.scan.error", errorFields(err));
    return jsonError(502, "scan-failed");
  }
}
