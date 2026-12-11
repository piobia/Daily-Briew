import { NextResponse, type NextRequest } from "next/server";
import { jsonError, requireSession } from "@/lib/guard";
import { mailDraft, type MailKind } from "@/lib/meeting/manage";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
const KINDS: MailKind[] = ["odwolanie", "nieaktualne", "przypomnienie"];

/** Domyślna treść maila do edycji przed wysłaniem (nic nie wysyła). */
export async function GET(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  const kind = req.nextUrl.searchParams.get("rodzaj") as MailKind;
  if (!/^[a-f0-9]{64}$/.test(id) || !KINDS.includes(kind)) return jsonError(400, "bad-request");
  const m = await g.stores.meetings.get(id);
  if (!m) return jsonError(404, "not-found");
  const account = await g.stores.accounts.get(m.accountId);
  return NextResponse.json({ ...mailDraft(kind, m, account?.email ?? "", (await g.stores.settings.get()).mailSignature), to: m.inviteeEmail }, { headers: { "Cache-Control": "private, no-store" } });
}
