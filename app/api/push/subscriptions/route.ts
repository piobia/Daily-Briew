import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { jsonError, requireSession } from "@/lib/guard";
import { subscriptionId } from "@/lib/push";

export const dynamic = "force-dynamic";

const b64url = z.string().regex(/^[A-Za-z0-9_-]+=*$/).max(200);
const subBody = z.object({
  // Tylko HTTPS: usługi push przeglądarek (FCM, Mozilla, Apple) zawsze podają adres https.
  endpoint: z.string().url().max(1000).startsWith("https://"),
  keys: z.object({ p256dh: b64url, auth: b64url }),
  deviceLabel: z.string().trim().max(40).default("Urządzenie"),
});

export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const subs = await g.stores.push.list();
  return NextResponse.json({ subscriptions: subs.map((s) => ({ id: s.id, deviceLabel: s.deviceLabel, createdAt: s.createdAt, lastOkAt: s.lastOkAt })) });
}

export async function POST(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const parsed = subBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const { endpoint, keys, deviceLabel } = parsed.data;
  const id = subscriptionId(endpoint);
  await g.stores.push.put({ id, endpoint, keys, deviceLabel, createdAt: new Date(), lastOkAt: null });
  return NextResponse.json({ id }, { status: 201 });
}

/** Usuwa subskrypcję po endpoincie (bieżące urządzenie) albo po id (lista urządzeń). */
export async function DELETE(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const body = (await req.json().catch(() => null)) as { endpoint?: unknown; id?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id : typeof body?.endpoint === "string" ? subscriptionId(body.endpoint) : null;
  if (!id) return jsonError(400, "bad-request");
  await g.stores.push.delete(id);
  return NextResponse.json({ ok: true });
}
