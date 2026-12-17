import { type NextRequest } from "next/server";
import { audioStorage } from "@/lib/deps";
import { getConfig } from "@/lib/config";
import { jsonError, publicLimited } from "@/lib/guard";
import { readAgendaFile } from "@/lib/meeting/agenda";
import { publicMeeting, tokenHash } from "@/lib/meeting/request";
import { getHub } from "@/lib/store";
import { storesForMeetingToken } from "@/lib/meeting/public-stores";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ token: string }> };

/** Plik agendy dla osoby zaproszonej: tylko z ważnym linkiem, zawsze jako pobranie. */
export async function GET(req: NextRequest, ctx: Ctx) {
  const { token } = await ctx.params;
  const limited = await publicLimited(req, token);
  if (limited) return limited;
  const stores = await storesForMeetingToken(getHub(), getConfig(), token);
  if (!stores || !(await publicMeeting(stores, token, new Date()))) return jsonError(404, "not-found");
  const m = await stores.meetings.get(tokenHash(token));
  const storage = audioStorage(getConfig());
  if (!m?.attachment || !storage) return jsonError(404, "not-found");
  const data = await readAgendaFile(storage, m.attachment);
  if (!data) return jsonError(404, "not-found");
  const ascii = m.attachment.name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": m.attachment.type,
      "Content-Length": String(data.length),
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(m.attachment.name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
