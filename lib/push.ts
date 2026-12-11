import { createHash } from "node:crypto";
import webpush from "web-push";
import type { BriefRecord } from "./brief/types";
import { errorFields, log } from "./log";
import type { PushStore, PushSubscriptionRecord } from "./store/types";

/** `buttons`: własne przyciski powiadomienia (każdy otwiera `url`); `actions`: Odtwórz/Pokaż briefu. */
export type PushPayload = { title: string; body: string; url: string; tag: string; actions: boolean; buttons?: { action: string; title: string }[] };

/** Wysyłka jednego powiadomienia; w testach podstawiamy własną. */
export type PushSender = (sub: PushSubscriptionRecord, payload: string) => Promise<void>;

export function webPushSender(vapid: { publicKey: string; privateKey: string }, subject: string): PushSender {
  return async (sub, payload) => {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, payload, {
      TTL: 4 * 3600,
      urgency: "high",
      vapidDetails: { subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
    });
  };
}

export function subscriptionId(endpoint: string): string {
  return createHash("sha256").update(endpoint).digest("hex");
}

/** Polska odmiana: 1 sprawa, 2–4 sprawy, 5+ spraw (ale 22 sprawy, 12 spraw). */
export function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return `${n} ${one}`;
  const d = n % 10;
  const t = n % 100;
  return `${n} ${d >= 2 && d <= 4 && (t < 12 || t > 14) ? few : many}`;
}

/** Treść powiadomienia bez tematów i nadawców: tylko godzina i liczby. */
export function briefPayload(brief: BriefRecord): PushPayload {
  const time = brief.slot?.time ?? new Date(brief.createdAt).toLocaleTimeString("pl-PL", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit" });
  const actions = brief.content?.actionRequired.length ?? 0;
  const events = brief.calendar?.events.filter((e) => !e.allDay).length ?? 0;
  const parts = [brief.kind === "calendar" ? null : plural(actions, "sprawa do załatwienia", "sprawy do załatwienia", "spraw do załatwienia"), plural(events, "wydarzenie", "wydarzenia", "wydarzeń")]
    .filter(Boolean)
    .join(", ");
  const title = brief.kind === "weekly" ? "Brief tygodniowy gotowy" : `Brief ${time} gotowy`;
  return { title, body: `${parts}.`, url: `/brief/${brief.id}`, tag: `brief-${brief.id}`, actions: true };
}

/** Wysyła do wszystkich urządzeń. 404/410 od usługi push usuwa martwą subskrypcję. */
export async function sendToAll(store: PushStore, send: PushSender, payload: PushPayload): Promise<{ sent: number; removed: number }> {
  const subs = await store.list();
  let sent = 0;
  let removed = 0;
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await send(sub, JSON.stringify(payload));
        sent++;
        await store.update(sub.id, { lastOkAt: new Date() });
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          await store.delete(sub.id);
          removed++;
        } else {
          log("WARNING", "push.error", { status, ...errorFields(err) });
        }
      }
    }),
  );
  log("INFO", "push.sent", { count: sent, reason: removed ? `removed-${removed}` : undefined });
  return { sent, removed };
}
