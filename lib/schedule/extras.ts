import { createHash } from "node:crypto";
import { accessTokenFor } from "../accounts/access";
import { applyExclusions, isExcluded, isImportant } from "../data/filters";
import type { Deps } from "../data/preview";
import { mergeEvents } from "../data/schedule";
import { listEvents } from "../google/calendar";
import {
  buildFollowUpQuery,
  getThreadLastMeta,
  listLabels,
  listMessages,
} from "../google/gmail";
import { mapLimit } from "../google/http";
import { errorFields, log } from "../log";
import { plural, sendToAll, type PushPayload, type PushSender } from "../push";
import type { AccountRecord, Settings, Stores } from "../store/types";
import { TZ } from "../time";
import { runMeetingReminders } from "../meeting/manage";
import { dueSlots } from "./slots";

/*
 * Przypomnienia z harmonogramu (co 5 minut, razem z briefami ze slotów):
 * maile bez Twojej odpowiedzi (raz dziennie), notatka przed spotkaniem
 * i prośby o termin bez odpowiedzi od 2 dni (przycisk „Przypomnij”).
 * Powiadomienie push nie zawiera tematów, nadawców ani tytułów spotkań.
 */

export type ExtrasDeps = {
  stores: Stores;
  data: Deps;
  push: PushSender | null;
  now: Date;
};

const DAY = 86400_000;
const hm = new Intl.DateTimeFormat("pl-PL", {
  timeZone: TZ,
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** Wątek, w którym ostatnie słowo należy do kogoś innego, od co najmniej `days` dni. */
export type WaitingMail = {
  accountId: string;
  threadId: string;
  from: string;
  subject: string;
  since: string;
  days: number;
};

/** Najwyżej tyle wątków sprawdzamy na konto (każdy to jedno zapytanie do Gmaila). */
const MAX_THREADS = 15;

async function waitingForAccount(
  data: Deps,
  account: AccountRecord,
  settings: Settings,
  now: Date,
): Promise<WaitingMail[]> {
  const days = settings.extras.followUp.days;
  const token = await accessTokenFor(data, account);
  const labels = await listLabels(data.fetcher, token);
  const names = new Map(labels.map((l) => [l.id, l.name]));
  const list = await listMessages(
    data.fetcher,
    token,
    buildFollowUpQuery(days),
    50,
  );
  // Wykluczone odpadają od razu; zostają tylko ważne (VIP albo „ważne” w Gmailu).
  const candidates = applyExclusions(
    list,
    settings.exclusions,
    names,
  ).kept.filter((m) => isImportant(m, settings.vip));
  const threadIds = [...new Set(candidates.map((m) => m.threadId))].slice(
    0,
    MAX_THREADS,
  );
  const me = account.email.toLowerCase();
  const found = await mapLimit(threadIds, 3, async (threadId) => {
    const last = await getThreadLastMeta(data.fetcher, token, threadId);
    if (!last) return null;
    if (last.from.address === me || last.labelIds.includes("SENT")) return null; // odpowiedziałeś
    if (!last.labelIds.includes("INBOX")) return null; // zarchiwizowany
    if (now.getTime() - last.date.getTime() < days * DAY) return null; // świeża wiadomość w wątku
    if (isExcluded(last, settings.exclusions, names)) return null;
    const item: WaitingMail = {
      accountId: account.id,
      threadId,
      from: last.from.name,
      subject: last.subject,
      since: last.date.toISOString(),
      days: Math.floor((now.getTime() - last.date.getTime()) / DAY),
    };
    return item;
  });
  return found.filter((m): m is WaitingMail => m !== null);
}

/** Maile czekające na odpowiedź ze wszystkich kont, najstarsze najpierw. */
export async function findWaiting(
  deps: { stores: Stores; data: Deps },
  now: Date,
): Promise<{ mails: WaitingMail[]; errors: { accountId: string }[] }> {
  const [settings, accounts] = await Promise.all([
    deps.stores.settings.get(),
    deps.stores.accounts.list(),
  ]);
  const errors: { accountId: string }[] = [];
  const lists = await Promise.all(
    accounts
      .filter((a) => a.status === "ok")
      .map((a) =>
        waitingForAccount(deps.data, a, settings, now).catch((err) => {
          log("WARNING", "followup.account-error", errorFields(err));
          errors.push({ accountId: a.id });
          return [] as WaitingMail[];
        }),
      ),
  );
  return {
    mails: lists.flat().sort((a, b) => a.since.localeCompare(b.since)),
    errors,
  };
}

/** „1 mail czeka”, „3 maile czekają”, „5 maili czeka”. */
export function waitingText(n: number, days: number): string {
  const word = plural(n, "mail", "maile", "maili");
  const verb =
    n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)
      ? "czekają"
      : "czeka";
  return `${word} ${verb} na Twoją odpowiedź dłużej niż ${plural(days, "dzień", "dni", "dni")}.`;
}

/** Raz dziennie o wybranej godzinie (okno startu jak dla slotów): powiadomienie, jeśli coś czeka. */
export async function runFollowUps(
  deps: ExtrasDeps,
  settings: Settings,
): Promise<number> {
  const f = settings.extras.followUp;
  if (!f.enabled || !deps.push) return 0;
  const due = dueSlots(
    [
      {
        id: "followup",
        label: "Bez odpowiedzi",
        time: f.time,
        days: [1, 2, 3, 4, 5, 6, 7],
        enabled: true,
        type: "full",
        windowHours: 0,
        createdAt: deps.now,
      },
    ],
    deps.now,
  );
  if (!due.length) return 0;
  // Znacznik przed sprawdzaniem: najwyżej jedno powiadomienie dziennie, nawet przy błędach.
  if (
    !(await deps.stores.notices.claim(
      due[0].runId,
      new Date(deps.now.getTime() + 3 * DAY),
    ))
  )
    return 0;
  const { mails } = await findWaiting(deps, deps.now);
  if (!mails.length) return 0;
  const payload: PushPayload = {
    title: "Maile bez odpowiedzi",
    body: waitingText(mails.length, f.days),
    url: "/czeka",
    tag: "followup",
    actions: false,
  };
  await sendToAll(deps.stores.push, deps.push, payload);
  log("INFO", "followup.sent", { count: mails.length });
  return mails.length;
}

export function meetingKey(iCalUID: string, start: Date): string {
  return `meet_${createHash("sha256").update(`${iCalUID}|${start.toISOString()}`).digest("hex").slice(0, 32)}`;
}

/** Adres strony z notatką: tylko identyfikatory, treść powstaje dopiero po otwarciu. */
export function noteUrl(
  accountId: string,
  calendarId: string,
  eventId: string,
): string {
  return `/notatka?${new URLSearchParams({ a: accountId, c: calendarId, e: eventId })}`;
}

/**
 * Spotkania zaczynające się w ciągu najbliższych `minutes` minut (ale nie za mniej
 * niż minutę) dostają jedno powiadomienie. Znacznik w Firestore chroni przed
 * powtórką przy kolejnym tyknięciu.
 */
export async function runMeetingNotes(
  deps: ExtrasDeps,
  settings: Settings,
): Promise<number> {
  const m = settings.extras.meetingNote;
  if (!m.enabled || !deps.push) return 0;
  const from = new Date(deps.now.getTime() + 60_000);
  const to = new Date(deps.now.getTime() + m.minutes * 60_000);
  const accounts = (await deps.stores.accounts.list()).filter(
    (a) => a.status === "ok",
  );
  const groups = await Promise.all(
    accounts.map(async (a) => {
      try {
        const token = await accessTokenFor(deps.data, a);
        const cals = a.calendars.filter((c) => c.selected);
        const events = (
          await Promise.all(
            cals.map((c) =>
              listEvents(deps.data.fetcher, token, c.id, from, to),
            ),
          )
        ).flat();
        return { accountId: a.id, events };
      } catch (err) {
        log("WARNING", "meeting.account-error", errorFields(err));
        return { accountId: a.id, events: [] };
      }
    }),
  );
  const upcoming = mergeEvents(groups).filter(
    (e) => !e.allDay && !e.declined && e.start >= from && e.start < to,
  );
  let sent = 0;
  for (const e of upcoming) {
    const key = meetingKey(e.iCalUID, e.start);
    if (
      !(await deps.stores.notices.claim(key, new Date(e.start.getTime() + DAY)))
    )
      continue;
    const mins = Math.max(
      1,
      Math.round((e.start.getTime() - deps.now.getTime()) / 60_000),
    );
    await sendToAll(deps.stores.push, deps.push, {
      title: `Spotkanie o ${hm.format(e.start)}`,
      body: `Za ${plural(mins, "minutę", "minuty", "minut")}. Dotknij, żeby odsłuchać krótką notatkę.`,
      url: noteUrl(e.accountIds[0], e.calendarId, e.id),
      tag: key,
      actions: true,
    });
    sent++;
  }
  if (sent) log("INFO", "meeting.sent", { count: sent });
  return sent;
}

/** Oba przypomnienia; błąd jednego nie zatrzymuje drugiego ani briefów. */
export async function runExtras(
  deps: ExtrasDeps,
): Promise<{ followUps: number; meetings: number; reminders: number }> {
  const settings = await deps.stores.settings.get();
  const safe = (name: string, p: Promise<number>) =>
    p.catch((err) => {
      log("ERROR", `${name}.error`, errorFields(err));
      return 0;
    });
  const [followUps, meetings, reminders] = await Promise.all([
    safe("followup", runFollowUps(deps, settings)),
    safe("meeting", runMeetingNotes(deps, settings)),
    safe("meeting-remind", runMeetingReminders(deps)),
  ]);
  return { followUps, meetings, reminders };
}
