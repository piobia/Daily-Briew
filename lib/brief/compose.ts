import type { BriefInput, MailItem } from "./input";
import { fmtDay, fmtTime } from "./input";
import type { ModelBrief } from "./schema";
import { normalizeScript } from "./speech";
import { SCRIPT_SECTIONS, type BriefContent, type Script } from "./types";

/**
 * Zamienia odpowiedź modelu na treść briefu. Odnośniki spoza danych wejściowych
 * odpadają, a konto, nadawcę i VIP dopisuje kod. Każdy mail trafia najwyżej raz.
 */
export function contentFromModel(input: BriefInput, out: ModelBrief): BriefContent {
  const mails = new Map(input.mails.map((m) => [m.ref, m]));
  const eventRefs = new Set(input.events.map((e) => e.ref));
  const used = new Set<string>();
  const take = (ref: string): MailItem | null => {
    const m = mails.get(ref.trim());
    if (!m || used.has(m.ref)) return null;
    used.add(m.ref);
    return m;
  };
  const isoDate = /^\d{4}-\d{2}-\d{2}$/;

  const actionRequired = out.actionRequired.flatMap((a) => {
    const m = take(a.ref);
    if (!m) return [];
    const date = a.deadline.date && isoDate.test(a.deadline.date) ? a.deadline.date : null;
    return [{ ref: m.ref, accountId: m.accountId, from: m.from.name, ask: a.ask.trim(), deadline: { date, text: a.deadline.text.trim() }, vip: m.vip }];
  });
  const otherEmails = out.otherEmails
    .map((g) => ({
      group: g.group.trim(),
      items: g.items.flatMap((i) => {
        const m = take(i.ref);
        return m ? [{ ref: m.ref, accountId: m.accountId, summary: i.summary.trim() }] : [];
      }),
    }))
    .filter((g) => g.items.length > 0);
  const calendarNotes = out.calendarNotes
    .filter((n) => eventRefs.has(n.eventRef.trim()) && n.note.trim())
    .map((n) => ({ eventRef: n.eventRef.trim(), note: n.note.trim() }));
  const proposedActions = out.proposedActions
    .filter((p) => (mails.has(p.sourceRef.trim()) || eventRefs.has(p.sourceRef.trim())) && p.suggestedCommand.trim())
    .slice(0, 3)
    .map((p) => ({ kind: p.kind, description: p.description.trim(), sourceRef: p.sourceRef.trim(), suggestedCommand: p.suggestedCommand.trim() }));

  return { version: 1, headline: out.headline.trim(), actionRequired, calendarNotes, otherEmails, proposedActions };
}

export function scriptFromModel(out: ModelBrief): Script {
  const s = {} as Script;
  for (const k of SCRIPT_SECTIONS) s[k] = normalizeScript(out.script[k] ?? "");
  return s;
}

/** Awaryjny brief bez modelu: ważne maile jako sprawy, reszta jako lista tematów, kalendarz z danych. */
export function fallbackBrief(input: BriefInput): { content: BriefContent; script: Script } {
  const important = input.mails.filter((m) => m.important);
  const rest = input.mails.filter((m) => !m.important);
  const timed = input.events.filter((e) => !e.allDay && !e.declined);
  const content: BriefContent = {
    version: 1,
    headline: important.length
      ? `${important.length} ważnych maili i ${timed.length} wydarzeń. Podsumowanie modelu było niedostępne.`
      : `${input.mails.length} maili i ${timed.length} wydarzeń. Podsumowanie modelu było niedostępne.`,
    actionRequired: important.map((m) => ({
      ref: m.ref,
      accountId: m.accountId,
      from: m.from.name,
      ask: m.subject,
      deadline: { date: null, text: "" },
      vip: m.vip,
    })),
    calendarNotes: [],
    otherEmails: rest.length ? [{ group: "Pozostałe maile", items: rest.map((m) => ({ ref: m.ref, accountId: m.accountId, summary: `${m.from.name}: ${m.subject}` })) }] : [],
    proposedActions: [],
  };
  const conflicts = input.events.filter((e) => e.conflict).length;
  const script: Script = {
    intro: normalizeScript(`Dzień dobry. To skrócony brief bez podsumowania. Masz ${input.mails.length} nowych maili i ${timed.length} wydarzeń w kalendarzu.`),
    actionRequired: important.length
      ? normalizeScript(`Ważne maile: ${important.slice(0, 5).map((m) => `od ${m.from.name}, w sprawie: ${m.subject}`).join(". ")}.`)
      : "",
    calendar: timed.length
      ? normalizeScript(
          `${timed
            .slice(0, 8)
            .map((e) => `${fmtDay(e.start)} o ${fmtTime(e.start)}: ${e.title}`)
            .join(". ")}.${conflicts ? " Uwaga, w kalendarzu są nakładające się spotkania." : ""}`,
        )
      : "W kalendarzu nie ma dziś spotkań.",
    otherEmails: rest.length ? `Pozostałych maili jest ${rest.length}. Lista jest na ekranie.` : "",
    proposedActions: "",
  };
  return { content, script };
}

export function scriptText(script: Script): string {
  return SCRIPT_SECTIONS.map((k) => script[k]).filter(Boolean).join("\n\n");
}

const DEADLINE_FMT = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "long", timeZone: "UTC" });

/** Tekst na ekran w Markdownie, składany przez kod (bez udziału modelu). */
export function screenText(input: BriefInput, content: BriefContent): string {
  const label = new Map(input.accounts.map((a) => [a.id, a.label]));
  const notes = new Map<string, string[]>();
  for (const n of content.calendarNotes) notes.set(n.eventRef, [...(notes.get(n.eventRef) ?? []), n.note]);
  const out: string[] = [`# Brief: ${fmtDay(input.now)}, ${fmtTime(input.now)}`, "", content.headline, ""];

  out.push("## Do załatwienia", "");
  if (!content.actionRequired.length) out.push("Nic pilnego.");
  for (const a of content.actionRequired) {
    const deadline = a.deadline.date ? DEADLINE_FMT.format(new Date(`${a.deadline.date}T00:00:00Z`)) : a.deadline.text;
    out.push(`- ${a.vip ? "★ " : ""}**${a.from}** (${label.get(a.accountId) ?? "?"}): ${a.ask}${deadline ? `, termin: ${deadline}` : ""}`);
  }
  out.push("", "## Kalendarz", "");
  if (!input.events.length) out.push("Brak wydarzeń.");
  for (const e of input.events) {
    const when = e.allDay ? "cały dzień" : `${fmtTime(e.start)}–${fmtTime(e.end)}`;
    const accounts = e.accountIds.map((id) => label.get(id) ?? "?").join(", ");
    const flags = [e.conflict ? "⚠ konflikt" : "", e.declined ? "odrzucone" : ""].filter(Boolean).join(", ");
    out.push(`- ${fmtDay(e.start)}, ${when}: ${e.title} (${accounts})${flags ? `, ${flags}` : ""}`);
    for (const n of notes.get(e.ref) ?? []) out.push(`  - ${n}`);
  }
  for (const g of input.calendar.shortGaps) {
    const a = input.events.find((e) => e.ref === g.beforeRef);
    const b = input.events.find((e) => e.ref === g.afterRef);
    if (a && b) out.push(`- Krótka przerwa (${g.minutes} min) między „${a.title}” a „${b.title}”`);
  }
  out.push("", "## Pozostałe maile", "");
  if (!content.otherEmails.length) out.push("Brak.");
  for (const g of content.otherEmails) {
    out.push(`**${g.group}**`);
    for (const i of g.items) out.push(`- ${i.summary} (${label.get(i.accountId) ?? "?"})`);
    out.push("");
  }
  out.push("## Proponowane działania", "");
  if (!content.proposedActions.length) out.push("Brak.");
  for (const p of content.proposedActions) out.push(`- ${p.description} Polecenie: „${p.suggestedCommand}”`);
  return out.join("\n").trim() + "\n";
}
