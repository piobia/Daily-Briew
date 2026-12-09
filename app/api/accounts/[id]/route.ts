import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { disconnectAccount } from "@/lib/accounts/access";
import { accountView } from "@/lib/accounts/view";
import { dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";

const patchBody = z
  .object({
    label: z.string().trim().min(1).max(40).optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    metadataOnly: z.boolean().optional(),
    calendars: z.array(z.object({ id: z.string().min(1).max(300), selected: z.boolean() })).max(250).optional(),
    gmailLabels: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  })
  .strict();

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  const account = await g.stores.accounts.get(id);
  if (!account) return jsonError(404, "not-found");
  const parsed = patchBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const p = parsed.data;
  const patch: Parameters<typeof g.stores.accounts.update>[1] = { updatedAt: new Date() };
  if (p.label !== undefined) patch.label = p.label;
  if (p.color !== undefined) patch.color = p.color.toLowerCase();
  if (p.metadataOnly !== undefined) patch.metadataOnly = p.metadataOnly;
  if (p.gmailLabels !== undefined) patch.gmailLabels = [...new Set(p.gmailLabels)];
  if (p.calendars !== undefined) {
    // Zmieniamy tylko wybór; lista kalendarzy pochodzi z Google, nie od klienta.
    const sel = new Map(p.calendars.map((c) => [c.id, c.selected]));
    patch.calendars = account.calendars.map((c) => ({ ...c, selected: sel.get(c.id) ?? c.selected }));
  }
  await g.stores.accounts.update(id, patch);
  const updated = await g.stores.accounts.get(id);
  return NextResponse.json({ account: accountView(updated!) });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const { id } = await ctx.params;
  const account = await g.stores.accounts.get(id);
  if (!account) return jsonError(404, "not-found");
  const { revoked } = await disconnectAccount(dataDeps(g.cfg, g.stores), account);
  log(revoked ? "INFO" : "WARNING", "account.disconnect", { reason: revoked ? "revoked" : "revoke-failed" });
  return NextResponse.json({ ok: true, revoked });
}
