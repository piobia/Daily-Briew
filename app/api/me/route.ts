import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { deleteAccount } from "@/lib/account-data";
import { getKeyring } from "@/lib/crypto";
import { audioStorage, dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { withClearedCookie } from "@/lib/http";
import { errorFields, log } from "@/lib/log";
import { DAILY_LIMITS, usageToday } from "@/lib/quota";
import { getHub } from "@/lib/store";
import { OWNER_ID } from "@/lib/users";
import { WIPE_WORD } from "@/lib/wipe";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const NO_STORE = { "Cache-Control": "private, no-store" };

/** Mój profil: dane z formularza rejestracji, dzisiejsze zużycie i limity. */
export async function GET(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const global = getHub().global;
  const user = await global.users.get(g.uid!);
  const owner = g.uid === OWNER_ID;
  return NextResponse.json(
    {
      owner,
      email: user?.emails[0] ?? g.session.email,
      profile: user?.profile ?? null,
      usage: owner ? null : await usageToday(global, g.uid!),
      limits: owner ? null : DAILY_LIMITS,
    },
    { headers: NO_STORE },
  );
}

const profile = z.object({
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(80),
  phone: z
    .string()
    .trim()
    .max(30)
    .refine((v) => v === "" || /^\+?[0-9 ()-]{6,30}$/.test(v))
    .transform((v) => v || null),
  company: z
    .string()
    .trim()
    .max(120)
    .transform((v) => v || null),
});

/** Poprawa danych z formularza (imię, nazwisko, telefon, firma). Adresu logowania nie da się zmienić. */
export async function PATCH(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g.response;
  const parsed = profile.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  await getHub().global.users.update(g.uid!, { profile: parsed.data });
  return NextResponse.json({ ok: true });
}

const confirm = z.object({ confirm: z.literal(WIPE_WORD) });

/** Usunięcie konta i wszystkich danych. Właściciel tej opcji nie ma (zostaje mu „Wyczyść wszystko”). */
export async function DELETE(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"], limit: "generate" });
  if (!g.ok) return g.response;
  if (g.uid === OWNER_ID || !g.uid) return jsonError(403, "owner-cannot-delete");
  if (!confirm.safeParse(await req.json().catch(() => null)).success) return jsonError(400, "confirm-required");
  try {
    await deleteAccount({ global: getHub().global, uid: g.uid, stores: g.stores, data: dataDeps(g.cfg, g.stores), audio: audioStorage(g.cfg), keyring: getKeyring() });
    await getHub().global.sessions.delete(g.hash);
    log("WARNING", "account.deleted");
    return withClearedCookie(NextResponse.json({ ok: true }), g.cfg);
  } catch (err) {
    log("ERROR", "account.delete-failed", errorFields(err));
    return jsonError(500, "delete-failed");
  }
}
