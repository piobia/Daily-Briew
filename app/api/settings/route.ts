import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { normalizeList } from "@/lib/data/filters";
import { currentPasskeys } from "@/lib/auth/passkey";
import { cleanSignature } from "@/lib/meeting/request";
import { jsonError, requireSession } from "@/lib/guard";
import { ASSISTANT_MODELS, BRIEF_MODELS } from "@/lib/store/types";

export const dynamic = "force-dynamic";

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const list = z.array(z.string().trim().max(200)).max(200);
const patchBody = z
  .object({
    vip: list.optional(),
    exclusions: z.object({ senders: list, domains: list, labels: list }).strict().optional(),
    shortGapMinutes: z.number().int().min(0).max(120).optional(),
    model: z.enum(BRIEF_MODELS).optional(),
    assistantModel: z.enum(ASSISTANT_MODELS).optional(),
    retentionDays: z.number().int().min(1).max(30).optional(),
    fullContentEnabled: z.boolean().optional(),
    scriptMinutes: z.number().int().min(1).max(10).optional(),
    audioEnabled: z.boolean().optional(),
    voiceId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
    voiceIdEn: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
    requirePasskey: z.boolean().optional(),
    mailSignature: z.string().max(600).optional(),
    extras: z
      .object({
        followUp: z.object({ enabled: z.boolean(), days: z.number().int().min(1).max(14), time: hhmm }).strict(),
        meetingNote: z.object({ enabled: z.boolean(), minutes: z.number().int().min(5).max(30) }).strict(),
        weekly: z.object({ enabled: z.boolean(), time: hhmm }).strict(),
      })
      .strict()
      .optional(),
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
  // Wymóg passkeya bez żadnego passkeya na tej domenie zamknąłby drogę logowania.
  if (p.requirePasskey === true && (await currentPasskeys(g.stores, g.cfg)).length === 0) return jsonError(409, "no-passkey");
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
    ...(p.assistantModel ? { assistantModel: p.assistantModel } : {}),
    ...(p.retentionDays !== undefined ? { retentionDays: p.retentionDays } : {}),
    ...(p.fullContentEnabled !== undefined ? { fullContentEnabled: p.fullContentEnabled } : {}),
    ...(p.scriptMinutes !== undefined ? { scriptMinutes: p.scriptMinutes } : {}),
    ...(p.audioEnabled !== undefined ? { audioEnabled: p.audioEnabled } : {}),
    ...(p.voiceId ? { voiceId: p.voiceId } : {}),
    ...(p.voiceIdEn ? { voiceIdEn: p.voiceIdEn } : {}),
    ...(p.extras ? { extras: p.extras } : {}),
    ...(p.requirePasskey !== undefined ? { requirePasskey: p.requirePasskey } : {}),
    ...(p.mailSignature !== undefined ? { mailSignature: cleanSignature(p.mailSignature) } : {}),
  };
  await g.stores.settings.put(next);
  return NextResponse.json({ settings: next });
}
