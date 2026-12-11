import { NextResponse, type NextRequest } from "next/server";
import { dataDeps } from "@/lib/deps";
import { speakToday, todayItems } from "@/lib/drive";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Ekran jazdy, „Kalendarz”: reszta dzisiejszego dnia i zdanie do przeczytania na głos. Tylko odczyt. */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  try {
    const items = await todayItems({ stores: g.stores, data: dataDeps(g.cfg, g.stores) }, new Date());
    return NextResponse.json({ items, spoken: speakToday(items) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    log("ERROR", "today.error", errorFields(err));
    return jsonError(502, "today-failed");
  }
}
