import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { dataDeps } from "@/lib/deps";
import { jsonError, requireSession } from "@/lib/guard";
import { log } from "@/lib/log";
import { DAILY_LIMITS, usageToday } from "@/lib/quota";
import {
  acceptRequest,
  MAX_USERS_LIMIT,
  registrationConfig,
  rejectRequest,
  renewVerifyLink,
  setBlocked,
  usedSeats,
} from "@/lib/registration";
import { acceptMail, rejectMail, sendFromOwner, senderAccount } from "@/lib/registration/mail";
import { getHub } from "@/lib/store";
import { OWNER_ID } from "@/lib/users";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "private, no-store" };

/** Panel Użytkownicy: tylko właściciel aplikacji. Innym udajemy, że trasy nie ma. */
async function ownerOnly(req: NextRequest) {
  const g = await requireSession(req, { stages: ["full"] });
  if (!g.ok) return g;
  if (g.uid !== OWNER_ID) return { ok: false as const, response: jsonError(404, "not-found") };
  return g;
}

/** Wnioski, konta (e-mail, dane z formularza, stan, dzisiejsze zużycie) i ustawienia. Bez żadnych danych z poczty. */
export async function GET(req: NextRequest) {
  const g = await ownerOnly(req);
  if (!g.ok) return g.response;
  const global = getHub().global;
  const [config, users, requests, accounts] = await Promise.all([registrationConfig(global), global.users.list(), global.registrations.list(), g.stores.accounts.list()]);
  const others = users.filter((u) => u.role !== "owner").sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const rows = await Promise.all(
    others.map(async (u) => ({
      id: u.id,
      email: u.emails[0] ?? "",
      name: u.profile ? `${u.profile.firstName} ${u.profile.lastName}` : null,
      phone: u.profile?.phone ?? null,
      company: u.profile?.company ?? null,
      status: u.status ?? "active",
      createdAt: u.createdAt,
      lastActiveAt: u.lastActiveAt ?? null,
      linkExpired: u.status === "invited" && !!u.verify && u.verify.expireAt.getTime() < Date.now(),
      usage: await usageToday(global, u.id),
    })),
  );
  return NextResponse.json(
    {
      config,
      seats: { used: usedSeats(users), max: config.maxUsers },
      limits: DAILY_LIMITS,
      canSendMail: !!senderAccount(accounts),
      requests: requests.map((r) => ({ id: r.id, email: r.email, firstName: r.firstName, lastName: r.lastName, phone: r.phone, company: r.company, purpose: r.purpose, createdAt: r.createdAt })),
      users: rows,
    },
    { headers: NO_STORE },
  );
}

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("config"), open: z.boolean(), maxUsers: z.number().int().min(0).max(MAX_USERS_LIMIT) }),
  z.object({ action: z.literal("accept"), id: z.string().regex(/^[a-f0-9]{32}$/) }),
  z.object({ action: z.literal("reject"), id: z.string().regex(/^[a-f0-9]{32}$/), notify: z.boolean() }),
  z.object({ action: z.enum(["block", "unblock", "resend"]), uid: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }),
]);

export async function POST(req: NextRequest) {
  const g = await ownerOnly(req);
  if (!g.ok) return g.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "bad-request");
  const global = getHub().global;
  const a = parsed.data;
  const linkFor = (token: string) => `${g.cfg.appOrigin}/rejestracja/potwierdz?t=${encodeURIComponent(token)}`;
  const mailDeps = dataDeps(g.cfg, g.stores);

  switch (a.action) {
    case "config":
      await global.registrationConfig.put({ open: a.open, maxUsers: a.maxUsers });
      log("INFO", "registration.config", { reason: a.open ? "open" : "closed", count: a.maxUsers });
      return NextResponse.json({ ok: true });
    case "accept": {
      const r = await acceptRequest(global, a.id);
      if (!r.ok) return NextResponse.json({ ok: false, error: r.error });
      const link = linkFor(r.token);
      const mail = await sendFromOwner(mailDeps, await g.stores.accounts.list(), acceptMail(r.user, link, g.cfg.appOrigin));
      log("INFO", "registration.accepted", { reason: mail });
      // Link pokazujemy tylko, gdy maila nie udało się wysłać (do przekazania inną drogą).
      return NextResponse.json({ ok: true, mail, link: mail === "sent" ? null : link });
    }
    case "reject": {
      const r = await rejectRequest(global, a.id);
      if (!r) return NextResponse.json({ ok: false, error: "not-found" });
      const mail = a.notify ? await sendFromOwner(mailDeps, await g.stores.accounts.list(), rejectMail(r, g.cfg.appOrigin)) : null;
      log("INFO", "registration.rejected", { reason: mail ?? "silent" });
      return NextResponse.json({ ok: true, mail });
    }
    case "resend": {
      const r = await renewVerifyLink(global, a.uid);
      if (!r) return NextResponse.json({ ok: false, error: "not-found" });
      const link = linkFor(r.token);
      const mail = await sendFromOwner(mailDeps, await g.stores.accounts.list(), acceptMail(r.user, link, g.cfg.appOrigin));
      return NextResponse.json({ ok: true, mail, link: mail === "sent" ? null : link });
    }
    case "block":
    case "unblock": {
      const ok = await setBlocked(global, a.uid, a.action === "block");
      log("INFO", `user.${a.action}`);
      return NextResponse.json({ ok });
    }
  }
}
