import { NextResponse, type NextRequest } from "next/server";
import { getConfig } from "@/lib/config";
import { log } from "@/lib/log";
import { checkServiceToken } from "@/lib/security/oidc";

export const dynamic = "force-dynamic";

/**
 * Wołane co 5 minut przez Cloud Scheduler z tokenem OIDC konta brief-invoker.
 * W etapie 1 tylko potwierdza, że łańcuch Scheduler → Cloud Run działa.
 * Logika slotów przychodzi w etapie 4.
 */
export async function POST(req: NextRequest) {
  const cfg = getConfig();
  const status = await checkServiceToken(req.headers.get("authorization"), {
    audience: cfg.tickAudience,
    email: cfg.invokerEmail,
  });
  if (status !== 200) {
    log("WARNING", "tick.rejected", { status });
    return NextResponse.json({ error: status === 401 ? "unauthorized" : "forbidden" }, { status });
  }
  log("INFO", "tick.ok");
  return new NextResponse(null, { status: 204 });
}
