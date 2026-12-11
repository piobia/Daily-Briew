import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { jsonError, requireSession } from "@/lib/guard";
import { editNote, MAX_NOTE_CHARS, noteView, setNoteArchived, setNoteDone } from "@/lib/notes";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

const id = z.string().uuid();
const body = z.object({ done: z.boolean().optional(), archived: z.boolean().optional(), text: z.string().trim().min(1).max(MAX_NOTE_CHARS).optional() });

/** Odhaczenie, przywrócenie, archiwum albo zmiana treści. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const noteId = id.safeParse((await ctx.params).id);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!noteId.success || !parsed.success) return jsonError(400, "bad-request");
  const now = new Date();
  let note = null;
  if (parsed.data.text !== undefined) {
    const e = await editNote(g.stores, noteId.data, parsed.data.text, now);
    if (e === "empty") return jsonError(400, "bad-request");
    note = e;
  }
  if (parsed.data.done !== undefined) note = await setNoteDone(g.stores, noteId.data, parsed.data.done, now);
  if (parsed.data.archived !== undefined) note = await setNoteArchived(g.stores, noteId.data, parsed.data.archived, now);
  if (!note) return jsonError(404, "not-found");
  return NextResponse.json({ item: noteView(note) });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const noteId = id.safeParse((await ctx.params).id);
  if (!noteId.success) return jsonError(400, "bad-request");
  await g.stores.notes.delete(noteId.data);
  return NextResponse.json({ ok: true });
}
