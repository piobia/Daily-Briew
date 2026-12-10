import { accessTokenFor, NeedsReconnectError } from "../accounts/access";
import type { GoogleOAuth } from "../auth/google";
import type { Kms } from "../crypto/kms";
import { listEvents, type CalEvent } from "../google/calendar";
import { buildGmailQuery, getMessageText, listLabels, listMessages, type MailMeta } from "../google/gmail";
import { GoogleApiError, mapLimit, type Fetcher } from "../google/http";
import { calendarWindow } from "../time";
import type { AccountRecord, AccountStore, Settings } from "../store/types";
import { applyExclusions, isImportant } from "./filters";
import { findConflicts, findShortGaps, mergeEvents } from "./schedule";

export type Deps = { kms: Kms; google: GoogleOAuth; accounts: AccountStore; fetcher: Fetcher };

export type PreviewMail = Omit<MailMeta, "labelIds"> & {
  accountId: string;
  important: boolean;
  labels: string[];
  /** Pełna treść: tylko przy generowaniu briefu, tylko ważne maile, nigdy w podglądzie. */
  body?: string | null;
};

export type AccountData = {
  accountId: string;
  mails: PreviewMail[];
  excludedCount: number;
  events: CalEvent[];
  error: null | "needs_reconnect" | "insufficient_scope" | "google_error";
};

/**
 * Pobiera dane jednego konta: maile z okna (metadane i fragment) oraz wydarzenia
 * z wybranych kalendarzy. Wykluczone maile odpadają tutaj, przed jakimkolwiek dalszym użyciem.
 */
export async function fetchAccountData(
  deps: Deps,
  account: AccountRecord,
  settings: Settings,
  /** mailsFrom = null: brief „sam kalendarz”, maile w ogóle nie są pobierane. */
  window: { mailsFrom: Date | null; calendarFrom: Date; calendarTo: Date },
  opts: { fullContent?: boolean; maxMails?: number } = {},
): Promise<AccountData> {
  const base = { accountId: account.id, mails: [], excludedCount: 0, events: [] };
  try {
    const token = await accessTokenFor(deps, account);
    const labels = window.mailsFrom ? await listLabels(deps.fetcher, token) : [];
    const labelNames = new Map(labels.map((l) => [l.id, l.name]));
    const all = window.mailsFrom
      ? await listMessages(deps.fetcher, token, buildGmailQuery({ after: window.mailsFrom, labels: account.gmailLabels }), opts.maxMails)
      : [];
    const { kept, excludedCount } = applyExclusions(all, settings.exclusions, labelNames);
    const mails: PreviewMail[] = kept
      .map(({ labelIds, ...m }) => ({
        ...m,
        snippet: account.metadataOnly ? null : m.snippet,
        accountId: account.id,
        important: isImportant({ ...m, labelIds }, settings.vip),
        labels: labelIds.map((id) => labelNames.get(id) ?? id).filter((n) => labels.some((l) => l.name === n && l.type === "user")),
      }))
      .sort((a, b) => b.date.getTime() - a.date.getTime());

    if (opts.fullContent && !account.metadataOnly) {
      // Najwyżej 10 najnowszych ważnych maili, żeby brief nie urósł ponad miarę.
      const important = mails.filter((m) => m.important).slice(0, 10);
      await mapLimit(important, 3, async (m) => {
        m.body = await getMessageText(deps.fetcher, token, m.id).catch(() => null);
      });
    }

    const selected = account.calendars.filter((c) => c.selected);
    const events = (
      await Promise.all(selected.map((c) => listEvents(deps.fetcher, token, c.id, window.calendarFrom, window.calendarTo)))
    ).flat();
    return { ...base, mails, excludedCount, events, error: null };
  } catch (err) {
    if (err instanceof NeedsReconnectError) return { ...base, error: "needs_reconnect" };
    if (err instanceof GoogleApiError && err.status === 403) return { ...base, error: "insufficient_scope" };
    if (err instanceof GoogleApiError) return { ...base, error: "google_error" };
    throw err;
  }
}

export async function buildPreview(deps: Deps, accounts: AccountRecord[], settings: Settings, now = new Date()) {
  const cal = calendarWindow(now);
  const window = { mailsFrom: new Date(now.getTime() - 24 * 3600_000), calendarFrom: cal.from, calendarTo: cal.to };
  const data = await Promise.all(accounts.map((a) => fetchAccountData(deps, a, settings, window)));
  const events = mergeEvents(data.map((d) => ({ accountId: d.accountId, events: d.events })));
  return {
    window,
    accounts: data.map((d) => ({ accountId: d.accountId, error: d.error, mailCount: d.mails.length, excludedCount: d.excludedCount })),
    mails: data.flatMap((d) => d.mails).sort((a, b) => b.date.getTime() - a.date.getTime()),
    events,
    conflicts: findConflicts(events).map((c) => ({ a: c.a.id, b: c.b.id })),
    shortGaps: findShortGaps(events, settings.shortGapMinutes).map((g) => ({ before: g.before.id, after: g.after.id, minutes: g.minutes })),
  };
}
