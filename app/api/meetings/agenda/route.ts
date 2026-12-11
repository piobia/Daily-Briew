import { NextResponse, type NextRequest } from "next/server";
import { audioStorage } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { MAX_AGENDA_BYTES, storeAgendaFile } from "@/lib/meeting/agenda";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Przesłanie pliku agendy (surowe bajty, nazwa w nagłówku X-File-Name). Zwraca opis pliku do prośby. */
export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_AGENDA_BYTES) return NextResponse.json({ file: null, note: "Plik jest większy niż 15 MB." });
  let name = "";
  try {
    name = decodeURIComponent(req.headers.get("x-file-name") ?? "");
  } catch {
    return jsonError(400, "bad-request");
  }
  const storage = audioStorage(g.cfg);
  if (!storage) return jsonError(503, "storage-unavailable");
  const data = Buffer.from(await req.arrayBuffer());
  try {
    const r = await storeAgendaFile(storage, name, data);
    if ("error" in r) return NextResponse.json({ file: null, note: r.error });
    return NextResponse.json({ file: r, note: null });
  } catch (err) {
    log("ERROR", "meeting.agenda-upload.error", errorFields(err));
    return jsonError(502, "upload-failed");
  }
}
