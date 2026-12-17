import { NextResponse, type NextRequest } from "next/server";
import { jsonError, requireSession } from "@/lib/guard";
import { getHub } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * Diagnostyka (etap 1, tymczasowo): jak żądanie dociera do aplikacji przez domenę (Firebase Hosting).
 * Potrzebne, żeby wybrać zaufany adres IP do limitów i sprawdzać domenę. Tylko właściciel, tylko jego żądanie.
 */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const user = g.uid ? await getHub().global.users.get(g.uid) : null;
  if (user?.role !== "owner") return jsonError(404, "not-found");
  const h = (n: string) => req.headers.get(n);
  return NextResponse.json({
    host: h("host"),
    xForwardedHost: h("x-forwarded-host"),
    xForwardedFor: h("x-forwarded-for"),
    forwarded: h("forwarded"),
    xRealIp: h("x-real-ip"),
    xFahClientIp: h("x-fah-client-ip"),
    fastlyClientIp: h("fastly-client-ip"),
    xCloudTraceContext: h("x-cloud-trace-context") ? "obecny" : null,
  });
}
