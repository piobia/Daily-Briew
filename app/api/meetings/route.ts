import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { actionView } from "@/lib/commands/actions";
import { dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { checkAgendaFile, MAX_AGENDA_TEXT } from "@/lib/meeting/agenda";
import { meetingGroup } from "@/lib/meeting/manage";
import { createMeetingRequest } from "@/lib/meeting/request";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const body = z.object({
  email: z.string().trim().min(3).max(200),
  title: z.string().trim().min(1).max(200),
  minutes: z.number().int().min(15).max(480),
  from: date,
  to: date,
  dayStart: hhmm,
  dayEnd: hhmm,
  onlyDays: z.array(date).max(366).optional(),
  agenda: z.string().max(MAX_AGENDA_TEXT + 500).nullish(),
  file: z.object({ id: z.string(), name: z.string().max(300), size: z.number() }).nullish(),
});

/** Moje prośby o termin (bez tokenów: w bazie jest tylko ich skrót). */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const now = new Date();
  const items = (await g.stores.meetings.list())
    .filter((m) => m.status !== "draft")
    .reverse()
    .slice(0, 40)
    .map((m) => ({
      id: m.id,
      inviteeEmail: m.inviteeEmail,
      title: m.title,
      minutes: m.minutes,
      status: m.status,
      picked: m.picked.filter((s) => new Date(s.start) > now),
      offeredCount: m.offered.length,
      inviteeNote: m.inviteeNote,
      booked: m.booked,
      group: meetingGroup(m, now),
      reschedule: !!m.rescheduleOf,
      remindedAt: m.remindedAt ? m.remindedAt.toISOString() : null,
      agenda: m.agenda ?? null,
      fileName: m.attachment?.name ?? null,
      expired: m.expireAt <= now,
      createdAt: m.createdAt.toISOString(),
    }));
  return NextResponse.json({ items }, { headers: { "Cache-Control": "private, no-store" } });
}

/** Nowa prośba: szkic + oczekująca akcja wysyłki. Mail wychodzi dopiero po /api/actions/{id}/confirm. */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const now = new Date();
  const { file, ...rest } = parsed.data;
  const attachment = file ? checkAgendaFile(file) : null;
  if (file && !attachment) return NextResponse.json({ action: null, note: "Tego pliku nie da się dołączyć." });
  try {
    const r = await createMeetingRequest({ stores: g.stores, data: dataDeps(g.cfg, g.stores) }, { ...rest, attachment, sessionHash: g.hash, conversationId: "", now, appOrigin: g.cfg.appOrigin });
    if ("error" in r) return NextResponse.json({ action: null, note: r.error });
    const rec = await g.stores.actions.get(r.actionId);
    return NextResponse.json({ action: rec ? actionView(rec, now) : null, note: null });
  } catch (err) {
    log("ERROR", "meeting.create.error", errorFields(err));
    return jsonError(502, "meeting-failed");
  }
}
