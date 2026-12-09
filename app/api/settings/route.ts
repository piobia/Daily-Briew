import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { normalizeList } from "@/lib/data/filters";
import { jsonError, requireSession } from "@/lib/guard";
import { BRIEF_MODELS } from "@/lib/store/types";

export const dynamic = "force-dynamic";

const list = z.array(z.string().trim().max(200)).max(200);
const patchBody = z
  .object({
    vip: list.optional(),
    exclusions: z.object({ senders: list, domains: list, labels: list }).strict().optional(),
    shortGapMinutes: z.number().int().min(0).max(120).optional(),
    model: z.enum(BRIEF_MODELS).optional(),
    retentionDays: z.number().int().min(1).max(30).optional(),
    fullContentEnabled: z.boolean().optional(),
    scriptMinutes: z.number().int().min(1).max(10).optional(),
    audioEnabled: z.boolean().optional(),
    voiceId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
    voiceIdEn: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  return NextResponse.json({ settings: await g.stores.settings.get() });
}

export async function PATCH(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const parsed = patchBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const cur = await g.stores.settings.get();
  const p = parsed.data;
  const next = {
    ...cur,
    ...(p.vip ? { vip: normalizeList(p.vip) } : {}),
    ...(p.exclusions
      ? {
          exclusions: {
            senders: normalizeList(p.exclusions.senders),
            domains: normalizeList(p.exclusions.domains).map((d) => d.replace(/^@/, "")),
            labels: normalizeList(p.exclusions.labels),
          },
        }
      : {}),
    ...(p.shortGapMinutes !== undefined ? { shortGapMinutes: p.shortGapMinutes } : {}),
    ...(p.model ? { model: p.model } : {}),
    ...(p.retentionDays !== undefined ? { retentionDays: p.retentionDays } : {}),
    ...(p.fullContentEnabled !== undefined ? { fullContentEnabled: p.fullContentEnabled } : {}),
    ...(p.scriptMinutes !== undefined ? { scriptMinutes: p.scriptMinutes } : {}),
    ...(p.audioEnabled !== undefined ? { audioEnabled: p.audioEnabled } : {}),
    ...(p.voiceId ? { voiceId: p.voiceId } : {}),
    ...(p.voiceIdEn ? { voiceIdEn: p.voiceIdEn } : {}),
  };
  await g.stores.settings.put(next);
  return NextResponse.json({ settings: next });
}
