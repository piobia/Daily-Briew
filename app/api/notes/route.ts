import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { jsonError, requireSession } from "@/lib/guard";
import { addNotes, MAX_NOTE_CHARS, noteView, sortNotes } from "@/lib/notes";

export const dynamic = "force-dynamic";

/** Zakładka „Notatki”: najpierw do zrobienia, potem odhaczone. */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const items = sortNotes(await g.stores.notes.list()).map(noteView);
  return NextResponse.json({ items }, { headers: { "Cache-Control": "private, no-store" } });
}

/** Nowa notatka wpisana ręcznie. Każda linia to osobny punkt. */
const body = z.object({ text: z.string().trim().min(1).max(MAX_NOTE_CHARS * 20) });

export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const r = await addNotes(g.stores, parsed.data.text.split(/\n+/), new Date());
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: 400 });
  return NextResponse.json({ items: r.added.map(noteView) });
}
