import { NextResponse, type NextRequest } from "next/server";
import { contactList } from "@/lib/contacts";
import { dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { errorFields, log } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Lista kontaktów do podpowiedzi (adres i nazwa); filtruje przeglądarka. */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  try {
    const items = await contactList({ stores: g.stores, data: dataDeps(g.cfg, g.stores) }, new Date());
    return NextResponse.json({ items }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    log("ERROR", "contacts.error", errorFields(err));
    return jsonError(502, "contacts-failed");
  }
}
