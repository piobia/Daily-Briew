import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { calendarStep } from "@/lib/commands/calendar-view";
import { dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const ref = z.string().regex(/^e\d{1,4}$/);
const minutes = z.number().int().min(5).max(1440);

const edit = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("create"),
    title: z.string().trim().min(1).max(200),
    date,
    time,
    minutes,
    calendar: z.string().regex(/^k\d{1,3}$/).optional(),
    location: z.string().trim().max(300).optional(),
    guests: z.array(z.string().trim().max(200)).max(20).optional(),
    description: z.string().trim().max(2000).optional(),
    /** „Edytuj” na karcie propozycji: nowa propozycja zastępuje tę. */
    replaces: z.string().uuid().optional(),
  }),
  z.object({ op: z.literal("update"), ref, title: z.string().trim().min(1).max(200).optional(), date: date.optional(), time: time.optional(), minutes: minutes.optional(), addGuests: z.array(z.string().trim().max(200)).max(20).optional() }),
  z.object({ op: z.literal("delete"), ref, scope: z.enum(["one", "following", "all"]).optional() }),
]);

const body = z.object({ conversationId: z.string().uuid().nullish(), edit: edit.optional() });

/**
 * Zakładka „Kalendarz”: bez `edit` lista na 14 dni, z `edit` propozycja zmiany.
 * Nic tu nie zapisuje w Google: zapis robi dopiero /api/actions/{id}/confirm.
 */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  try {
    const r = await calendarStep({ stores: g.stores, data: dataDeps(g.cfg, g.stores) }, { sessionHash: g.hash, conversationId: parsed.data.conversationId, edit: parsed.data.edit, now: new Date() });
    return NextResponse.json(r, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    log("ERROR", "calendar.error", errorFields(err));
    return jsonError(502, "calendar-failed");
  }
}
