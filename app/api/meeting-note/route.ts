import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { NeedsReconnectError } from "@/lib/accounts/access";
import { dataDeps, noteCall } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { meetingNote } from "@/lib/meeting/note";
import { ProviderApiError } from "@/lib/providers/types";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const body = z.object({
  a: z.string().min(1).max(64),
  c: z.string().min(1).max(256),
  e: z.string().min(1).max(1024),
});

/** Notatka przed spotkaniem (strona /notatka z powiadomienia). */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"], limit: "ai" });
  if (!g.ok) return g.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  try {
    const note = await meetingNote(
      {
        stores: g.stores,
        data: dataDeps(g.cfg, g.stores),
        call: noteCall(g.cfg),
      },
      {
        accountId: parsed.data.a,
        calendarId: parsed.data.c,
        eventId: parsed.data.e,
      },
    );
    if (!note) return jsonError(404, "not-found");
    log("INFO", "meeting.note", { reason: note.source });
    return NextResponse.json(
      { note },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    if (err instanceof NeedsReconnectError)
      return jsonError(409, "needs-reconnect");
    if (err instanceof ProviderApiError && err.status === 404)
      return jsonError(404, "not-found");
    log("WARNING", "meeting.note-error", errorFields(err));
    return jsonError(502, "note-failed");
  }
}
