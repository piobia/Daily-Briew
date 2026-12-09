import { NextResponse, type NextRequest } from "next/server";
import { jsonError, requireSession } from "@/lib/guard";

export const dynamic = "force-dynamic";

const PAGE = 20;

/** Historia briefów, najnowsze najpierw. ?przed=<ms> pobiera starsze. */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const raw = req.nextUrl.searchParams.get("przed");
  const before = raw ? new Date(Number(raw)) : undefined;
  if (before && Number.isNaN(before.getTime())) return jsonError(400, "bad-request");
  const items = await g.stores.briefs.list({ limit: PAGE, before, now: new Date() });
  return NextResponse.json({
    items: items.map((b) => ({
      id: b.id,
      createdAt: b.createdAt.toISOString(),
      status: b.status,
      trigger: b.trigger,
      source: b.source,
      headline: b.content?.headline ?? null,
      actionCount: b.content?.actionRequired.length ?? 0,
      eventCount: b.calendar?.events.length ?? 0,
      mailCount: b.stats?.mailCount ?? 0,
    })),
    next: items.length === PAGE ? String(items[items.length - 1].createdAt.getTime()) : null,
  });
}
