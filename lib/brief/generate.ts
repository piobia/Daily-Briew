import { randomBytes } from "node:crypto";
import { isImportant } from "../data/filters";
import { fetchAccountData, type Deps } from "../data/preview";
import { mergeEvents } from "../data/schedule";
import { errorFields, log } from "../log";
import { briefPayload, sendToAll, type PushSender } from "../push";
import { calendarWindow, weekAheadWindow } from "../time";
import type { SlotRecord, Settings, Stores } from "../store/types";
import { contentFromModel, fallbackBrief, scriptFromModel, screenText } from "./compose";
import { buildInput, buildUserPrompt, SYSTEM_PROMPT } from "./input";
import { generateWithRetry, type ModelCall } from "./model";
import type { BriefRecord } from "./types";
import { generateAudio, type AudioDeps } from "../audio/generate";
import type { Quota } from "../quota";

/** Dłużej niż limit żądania Cloud Run (300 s): po tym czasie poprzednia próba na pewno nie żyje. */
export const LEASE_MS = 6 * 60_000;
const RUN_TTL_MS = 30 * 86400_000;

export function newBriefId(): string {
  return randomBytes(12).toString("base64url");
}

/** Klucz przebiegu ręcznego: jeden na minutę, więc podwójne kliknięcie nie tworzy dwóch briefów. */
export function manualRunId(now: Date): string {
  return `manual_${now.toISOString().slice(0, 16).replace(/[-:T]/g, "")}`;
}

export function retentionMs(settings: Settings): number {
  return Math.min(30, Math.max(1, settings.retentionDays)) * 86400_000;
}

/**
 * Tworzy przebieg i pusty brief w stanie „queued”. Zwraca null, gdy przebieg
 * o tym kluczu już istnieje (np. drugie kliknięcie w tej samej minucie).
 */
export async function createRun(
  stores: Stores,
  p: { runId: string; trigger: "manual" | "slot"; now: Date; slot?: SlotRecord },
): Promise<{ runId: string; briefId: string; created: boolean }> {
  const settings = await stores.settings.get();
  const briefId = newBriefId();
  const created = await stores.runs.create({
    id: p.runId,
    briefId,
    status: "queued",
    attempts: 0,
    leaseUntil: null,
    error: null,
    createdAt: p.now,
    updatedAt: p.now,
    expireAt: new Date(p.now.getTime() + RUN_TTL_MS),
  });
  if (!created) {
    const existing = await stores.runs.get(p.runId);
    return { runId: p.runId, briefId: existing?.briefId ?? "", created: false };
  }
  const kind = p.slot?.type ?? "full";
  const cal = kind === "weekly" ? weekAheadWindow(p.now) : calendarWindow(p.now);
  const windowHours = p.slot?.windowHours ?? 24;
  const brief: BriefRecord = {
    id: briefId,
    runId: p.runId,
    trigger: p.trigger,
    kind,
    slot: p.slot ? { id: p.slot.id, label: p.slot.label, time: p.slot.time } : null,
    status: "queued",
    createdAt: p.now,
    expireAt: new Date(p.now.getTime() + retentionMs(settings)),
    window: {
      mailsFrom: kind === "calendar" ? null : new Date(p.now.getTime() - windowHours * 3600_000),
      calendarFrom: cal.from,
      calendarTo: cal.to,
    },
    accounts: [],
    content: null,
    calendar: null,
    refs: {},
    screenText: null,
    script: null,
    source: null,
    fallbackReason: null,
    model: null,
    usage: null,
    stats: null,
    error: null,
  };
  await stores.briefs.create(brief);
  return { runId: p.runId, briefId, created: true };
}

export type GenerateDeps = {
  stores: Stores;
  data: Deps;
  modelCall: ModelCall | null;
  push?: PushSender | null;
  /** Speechify + Cloud Storage; null = bez nagrania (aplikacja czyta głosem przeglądarki). */
  audio?: AudioDeps | null;
  /** Dzienne limity konta (briefy, minuty nagrań). Brak = bez limitów. */
  quota?: Quota | null;
  now?: () => Date;
};

/**
 * Generuje brief dla przebiegu. Bezpieczne przy ponowieniach: skończony przebieg
 * jest pomijany („skipped”), a zajęty przez inną próbę zwraca „busy”, żeby
 * kolejka spróbowała później (gdyby tamta próba padła, dzierżawa wygaśnie).
 */
export async function runGeneration(deps: GenerateDeps, runId: string): Promise<"done" | "skipped" | "busy" | "failed"> {
  const now = deps.now ?? (() => new Date());
  const run = await deps.stores.runs.claim(runId, now(), LEASE_MS);
  if (!run) {
    const existing = await deps.stores.runs.get(runId);
    return existing && existing.status === "generating" ? "busy" : "skipped";
  }
  const { stores } = deps;
  // Dzienny limit briefów: liczony raz na przebieg (przy pierwszej próbie, nie przy ponowieniach z kolejki).
  if (deps.quota && run.attempts <= 1 && !(await deps.quota.take("briefs", 1))) {
    await stores.runs.update(run.id, { status: "failed", leaseUntil: null, error: "daily-limit", updatedAt: now() });
    await stores.briefs.update(run.briefId, { status: "failed", error: "daily-limit" });
    log("INFO", "brief.daily-limit", { runId: run.id });
    return "failed";
  }
  await stores.briefs.update(run.briefId, { status: "generating" });
  try {
    const brief = await stores.briefs.get(run.briefId);
    if (!brief) throw new Error("brief-missing");
    const [settings, allAccounts] = await Promise.all([stores.settings.get(), stores.accounts.list()]);
    const accounts = allAccounts.filter((a) => a.status === "ok");
    const window = brief.window;

    // Wykluczone maile odpadają w fetchAccountData, zanim cokolwiek zbudujemy.
    const data = await Promise.all(
      accounts.map((a) => {
        // „Tylko nowe maile”: od poprzedniego briefu danego konta, nie dalej niż okno slotu.
        const from =
          brief.kind === "new_mail" && a.lastBriefAt && window.mailsFrom && a.lastBriefAt > window.mailsFrom ? a.lastBriefAt : window.mailsFrom;
        return fetchAccountData(deps.data, a, settings, { ...window, mailsFrom: from }, {
          fullContent: settings.fullContentEnabled,
          maxMails: brief.kind === "weekly" ? 100 : undefined,
        });
      }),
    );
    const events = mergeEvents(data.map((d) => ({ accountId: d.accountId, events: d.events })));
    const input = buildInput({
      now: now(),
      accounts,
      mails: data.flatMap((d) => d.mails),
      events,
      shortGapMinutes: settings.shortGapMinutes,
      isVip: (m) => isImportant({ ...m, labelIds: [] }, settings.vip),
    });

    let source: "model" | "fallback" = "fallback";
    let fallbackReason: string | null = "no-api-key";
    let model: string | null = null;
    let usage: BriefRecord["usage"] = null;
    let result = fallbackBrief(input);
    if (deps.modelCall) {
      const r = await generateWithRetry(deps.modelCall, { model: settings.model, system: SYSTEM_PROMPT, user: buildUserPrompt(input, { scriptMinutes: settings.scriptMinutes, kind: brief.kind }) });
      if (r.ok) {
        result = { content: contentFromModel(input, r.brief), script: scriptFromModel(r.brief) };
        source = "model";
        fallbackReason = null;
        model = r.model;
        usage = r.usage;
      } else {
        fallbackReason = r.reason;
      }
    }

    const doneAt = now();
    await stores.briefs.update(run.briefId, {
      status: "done",
      accounts: input.accounts.map(({ id, label, color, email, provider }) => ({ id, label, color, email, ...(provider ? { provider } : {}) })),
      content: result.content,
      calendar: input.calendar,
      refs: input.refs,
      screenText: screenText(input, result.content),
      script: result.script,
      source,
      fallbackReason,
      model,
      usage,
      stats: {
        mailCount: input.mails.length,
        excludedCount: data.reduce((n, d) => n + d.excludedCount, 0),
        accountErrors: data.filter((d) => d.error).map((d) => ({ accountId: d.accountId, error: d.error! })),
      },
    });
    await stores.runs.update(run.id, { status: "done", leaseUntil: null, updatedAt: doneAt });
    await Promise.all(accounts.map((a) => stores.accounts.update(a.id, { lastBriefAt: doneAt })));
    // Nagranie po zapisaniu tekstu: brief jest już widoczny, a powiadomienie przychodzi z gotowym audio.
    if (deps.audio && settings.audioEnabled) {
      await generateAudio(stores, deps.audio, run.briefId, settings.voiceId, "pl", deps.quota).catch((err) => log("WARNING", "audio.error", errorFields(err)));
    }
    // Powiadomienie tylko dla briefów z harmonogramu: przy „Brief teraz” i tak patrzysz na ekran.
    if (brief.trigger === "slot" && deps.push) {
      const done = await stores.briefs.get(run.briefId);
      if (done) await sendToAll(stores.push, deps.push, briefPayload(done)).catch((err) => log("WARNING", "push.failed", errorFields(err)));
    }
    log("INFO", "brief.done", {
      runId: run.id,
      briefId: run.briefId,
      count: input.mails.length,
      reason: fallbackReason ?? "model",
    });
    return "done";
  } catch (err) {
    log("ERROR", "brief.error", { runId: run.id, briefId: run.briefId, ...errorFields(err) });
    // Po trzech próbach poddajemy się; wcześniej zwalniamy dzierżawę, żeby ponowienie z kolejki mogło spróbować.
    const final = run.attempts >= 3;
    await stores.runs.update(run.id, { status: final ? "failed" : "queued", leaseUntil: null, error: "generation-error", updatedAt: now() });
    await stores.briefs.update(run.briefId, { status: final ? "failed" : "queued", error: final ? "generation-error" : null });
    if (!final) throw err;
    return "failed";
  }
}
