import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { meetingSlots } from "@/lib/commands/meeting";
import { dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const body = z.object({
  find: z
    .object({
      with: z.array(z.string().trim().min(1).max(200)).max(5),
      from: date,
      to: date,
      durationMinutes: z.number().int().min(15).max(480),
      dayStart: hhmm,
      dayEnd: hhmm,
    })
    .optional(),
});

/** Wspólne wolne okna z innymi osobami (tylko zajętość). Nic nie zapisuje i nic nie wysyła. */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  try {
    const r = await meetingSlots({ stores: g.stores, data: dataDeps(g.cfg, g.stores) }, { sessionHash: g.hash, now: new Date(), find: parsed.data.find });
    return NextResponse.json(r, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    log("ERROR", "meeting.error", errorFields(err));
    return jsonError(502, "meeting-failed");
  }
}
