import { NextResponse, type NextRequest } from "next/server";
import { buildPreview } from "@/lib/data/preview";
import { dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";

export const dynamic = "force-dynamic";

/** Podgląd danych, z których powstanie brief: maile z 24 h i kalendarz od dziś do jutra 12:00. */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  try {
    const [accounts, settings] = await Promise.all([g.stores.accounts.list(), g.stores.settings.get()]);
    const preview = await buildPreview(dataDeps(g.cfg, g.stores), accounts, settings);
    log("INFO", "preview.ok", { count: preview.mails.length });
    return NextResponse.json(preview);
  } catch (err) {
    log("ERROR", "preview.error", errorFields(err));
    return jsonError(500, "preview-failed");
  }
}
