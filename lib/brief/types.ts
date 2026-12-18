import type { BriefKind, RunStatus } from "../store/types";

export const SCRIPT_SECTIONS = ["intro", "actionRequired", "calendar", "otherEmails", "proposedActions"] as const;
export type ScriptSection = (typeof SCRIPT_SECTIONS)[number];
export type Script = Record<ScriptSection, string>;

/** Treść briefu zapisana w historii (version 1). */
export type BriefContent = {
  version: 1;
  headline: string;
  actionRequired: {
    ref: string;
    accountId: string;
    from: string;
    ask: string;
    deadline: { date: string | null; text: string };
    vip: boolean;
  }[];
  calendarNotes: { eventRef: string; note: string }[];
  otherEmails: { group: string; items: { ref: string; accountId: string; summary: string }[] }[];
  proposedActions: {
    kind: "create_event" | "reply_draft" | "reschedule";
    description: string;
    sourceRef: string;
    suggestedCommand: string;
  }[];
};

/** Kalendarz policzony przez kod: to on, a nie model, decyduje o godzinach. */
export type CalendarView = {
  events: {
    ref: string;
    title: string;
    start: string; // ISO
    end: string; // ISO
    allDay: boolean;
    location: string | null;
    accountIds: string[];
    conflict: boolean;
  }[];
  shortGaps: { beforeRef: string; afterRef: string; minutes: number }[];
};

/** Odnośnik m1 → wątek w Gmailu (do linku „Otwórz w Gmailu”). Zostaje na serwerze i w Twojej historii. */
export type MailRef = { accountId: string; threadId: string; subject: string; from: string };

/** Nagranie briefu: osobny plik MP3 na każdy fragment skryptu (sekcja albo jej część). */
export type BriefAudio = {
  status: "pending" | "ready" | "failed";
  voiceId: string;
  parts: { section: ScriptSection; bytes: number }[];
  /** Znaki rozliczone przez Speechify (koszt). */
  chars: number;
  error: string | null;
  updatedAt: Date;
};

export type Lang = "pl" | "en";

/** Angielska wersja briefu: powstaje dopiero po „Przetłumacz” (tekst, potem nagranie). */
export type BriefEnglish = {
  status: "pending" | "ready" | "failed";
  content: BriefContent | null;
  script: Script | null;
  audio: BriefAudio | null;
  error: string | null;
  updatedAt: Date;
};

export type BriefRecord = {
  id: string;
  runId: string;
  trigger: "manual" | "slot";
  kind: BriefKind;
  /** Slot, z którego powstał brief (null dla „Brief teraz”). */
  slot: { id: string; label: string; time: string } | null;
  status: RunStatus;
  createdAt: Date;
  expireAt: Date;
  /** mailsFrom = null: brief bez maili (sam kalendarz). Dla „new_mail” każde konto liczy od swojego poprzedniego briefu. */
  window: { mailsFrom: Date | null; calendarFrom: Date; calendarTo: Date };
  /** Etykiety kont z chwili generowania (np. a1 → „Prywatne”). */
  accounts: { id: string; label: string; color: string; email: string; provider?: "google" | "microsoft" }[];
  content: BriefContent | null;
  calendar: CalendarView | null;
  refs: Record<string, MailRef>;
  screenText: string | null;
  script: Script | null;
  /** Brak pola w starszych briefach = brak nagrania. */
  audio?: BriefAudio | null;
  /** Brak pola = brief nie był tłumaczony. */
  en?: BriefEnglish | null;
  /** model = odpowiedź Claude, fallback = brief złożony przez kod. */
  source: "model" | "fallback" | null;
  fallbackReason: string | null;
  model: string | null;
  usage: { inputTokens: number; outputTokens: number } | null;
  stats: { mailCount: number; excludedCount: number; accountErrors: { accountId: string; error: string }[] } | null;
  error: string | null;
};
