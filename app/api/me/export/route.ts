import { NextResponse, type NextRequest } from "next/server";
import { exportUserData } from "@/lib/account-data";
import { requireSession } from "@/lib/guard";
import { log } from "@/lib/log";
import { getHub } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Pobierz moje dane: jeden plik JSON (bez tokenów i kluczy). */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"], limit: "generate" });
  if (!g.ok) return g.response;
  const data = await exportUserData(g.stores, await getHub().global.users.get(g.uid!));
  log("INFO", "account.exported");
  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="daily-brief-moje-dane-${day}.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}
