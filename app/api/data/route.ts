import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { audioStorage, dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";
import { WIPE_WORD, wipeAll } from "@/lib/wipe";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const body = z.object({ confirm: z.literal(WIPE_WORD) });

/** „Wyczyść wszystko”: wymaga pełnej sesji, CSRF i wpisanego słowa USUŃ. */
export async function DELETE(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"], limit: "generate" });
  if (!g.ok) return g.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "confirm-required");
  try {
    const r = await wipeAll({ stores: g.stores, data: dataDeps(g.cfg, g.stores), audio: audioStorage(g.cfg) });
    log("WARNING", "data.wiped", { count: r.briefs + r.runs + r.actions + r.conversations + r.audio, reason: r.revokeFailed ? "revoke-failed" : "ok" });
    return NextResponse.json(r);
  } catch (err) {
    log("ERROR", "data.wipe-failed", errorFields(err));
    return jsonError(500, "wipe-failed");
  }
}
