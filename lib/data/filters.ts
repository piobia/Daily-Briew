import type { MailMeta } from "../providers/types";
import type { Settings } from "../store/types";

/** Porządkuje listę z ustawień: małe litery, bez spacji i pustych wpisów, bez duplikatów. */
export function normalizeList(items: string[]): string[] {
  return [...new Set(items.map((s) => s.trim().toLowerCase()).filter(Boolean))];
}

function domainMatches(domain: string, rule: string): boolean {
  const r = rule.replace(/^@/, "");
  return !!r && (domain === r || domain.endsWith(`.${r}`));
}

export type LabelNames = Map<string, string>; // id etykiety → nazwa

/**
 * Czy mail jest wykluczony: nadawca, domena (także subdomeny) albo etykieta z listy.
 * Wykluczony mail odpada w kodzie, zanim cokolwiek opuści serwer.
 */
export function isExcluded(mail: MailMeta, ex: Settings["exclusions"], labelNames: LabelNames): boolean {
  const senders = normalizeList(ex.senders);
  const domains = normalizeList(ex.domains);
  const labels = normalizeList(ex.labels);
  if (senders.includes(mail.from.address)) return true;
  if (domains.some((d) => domainMatches(mail.from.domain, d))) return true;
  if (labels.length) {
    const names = mail.labelIds.map((id) => (labelNames.get(id) ?? id).toLowerCase());
    if (names.some((n) => labels.includes(n))) return true;
  }
  return false;
}

/** Ważny mail: nadawca z listy VIP (adres albo @domena) albo etykieta IMPORTANT od Gmaila. */
export function isImportant(mail: MailMeta, vip: string[]): boolean {
  if (mail.labelIds.includes("IMPORTANT")) return true;
  return normalizeList(vip).some((v) => (v.includes("@") && !v.startsWith("@") ? v === mail.from.address : domainMatches(mail.from.domain, v)));
}

export function applyExclusions<T extends MailMeta>(
  mails: T[],
  ex: Settings["exclusions"],
  labelNames: LabelNames,
): { kept: T[]; excludedCount: number } {
  const kept = mails.filter((m) => !isExcluded(m, ex, labelNames));
  return { kept, excludedCount: mails.length - kept.length };
}
