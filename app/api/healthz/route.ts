import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Publiczny test życia (bez żadnych danych), przydatny po wdrożeniu. */
export function GET() {
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
