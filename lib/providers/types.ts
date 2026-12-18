/**
 * Etap 3: wspólne kontrakty poczty i kalendarza. Każdy dostawca (dziś Google, potem Microsoft,
 * IMAP/CalDAV) dostarcza te same operacje i typy; reszta aplikacji nie wie, z kim rozmawia.
 * Typy danych są neutralne: pola, które Gmail lub Kalendarz Google zwracają dziś, z tym samym znaczeniem.
 */

export type ProviderId = "google" | "microsoft";

/** Błąd wywołania API dostawcy. Treść odpowiedzi nie jest zachowywana (może zawierać dane). */
export class ProviderApiError extends Error {
  constructor(
    readonly status: number,
    readonly api: string,
    readonly provider: ProviderId,
  ) {
    super(`${provider}-api-${api}-${status}`);
    this.name = "ProviderApiError";
  }
  get code() {
    return this.status;
  }
}

// ── Poczta ──────────────────────────────────────────────────────────────────

export type Sender = { name: string; address: string; domain: string };

export type MailMeta = {
  id: string;
  threadId: string;
  from: Sender;
  subject: string;
  date: Date;
  /** Fragment treści. Usuwany dla kont w trybie „tylko metadane”. */
  snippet: string | null;
  /** Etykiety lub foldery wiadomości (id z listLabels; systemowe: INBOX, IMPORTANT, CATEGORY_…). */
  labelIds: string[];
};

export type MailLabel = { id: string; name: string; type: "system" | "user" };

/** Ostatnia wiadomość wątku z nagłówkami potrzebnymi do odpowiedzi i sprawdzenia wykluczeń. */
export type ThreadMessage = MailMeta & {
  messageIdHeader: string | null;
  references: string | null;
  replyTo: string | null;
  text: string | null;
};

export type MailCategory = "promotions" | "social" | "updates" | "forums";

/**
 * Zapytanie o listę maili, niezależne od dostawcy. Dostawca tłumaczy je na swój język zapytań
 * (Gmail: składnia wyszukiwarki). `text` to wolny tekst użytkownika: dostawca przekazuje go do
 * własnej wyszukiwarki (w Gmailu działają też operatory, np. from:, newer_than:).
 */
export type MailQuery = {
  /** Gdzie szukać. Brak: wszędzie. */
  folder?: "inbox" | "sent";
  /** Dodatkowe etykiety (nazwy): wiadomość w skrzynce odbiorczej ALBO z którąś z etykiet. */
  orLabels?: string[];
  /** Pominięte kategorie (tam, gdzie dostawca je ma). */
  skip?: MailCategory[];
  after?: Date;
  newerThanDays?: number;
  olderThanDays?: number;
  /** Od lub do któregoś z adresów. */
  participants?: string[];
  text?: string;
};

export type ReplyDraft = { to: string; subject: string; inReplyTo: string | null; references: string | null; body: string };

export type MailCapabilities = {
  /** Etykiety (Gmail) albo foldery do filtrowania briefu. */
  labels: boolean;
  /** Kategorie (Promocje, Społeczności…). */
  categories: boolean;
  /** Oznaczenie „ważne” nadawane przez dostawcę (Gmail: IMPORTANT). */
  importance: boolean;
  drafts: boolean;
  trash: boolean;
  send: boolean;
};

export interface MailProvider {
  readonly id: ProviderId;
  readonly capabilities: MailCapabilities;
  listLabels(): Promise<MailLabel[]>;
  search(q: MailQuery, max?: number): Promise<MailMeta[]>;
  /** Adresy z nagłówków From/To/Cc pasujących wiadomości (podpowiedzi kontaktów). */
  searchAddresses(q: MailQuery, max?: number): Promise<Sender[]>;
  getMessageText(id: string, maxChars?: number): Promise<string | null>;
  getMessageWithText(id: string, maxChars?: number): Promise<MailMeta & { text: string | null }>;
  getThreadLatest(threadId: string, maxChars?: number): Promise<ThreadMessage | null>;
  getThreadLastMeta(threadId: string): Promise<(MailMeta & { count: number }) | null>;
  /** Ostatnie wiadomości wątku (najstarsza pierwsza) z tekstem: kontekst odpowiedzi typu „Okej”. */
  getThreadMessages(threadId: string, maxMessages?: number, maxChars?: number): Promise<(MailMeta & { text: string | null })[]>;
  /** Wersja robocza odpowiedzi w wątku. Nic nie jest wysyłane. */
  createReplyDraft(threadId: string, draft: ReplyDraft): Promise<string | null>;
  /** Do kosza (odwracalne), nigdy trwałe usunięcie. */
  trashThread(threadId: string): Promise<void>;
}

// ── Kalendarz ───────────────────────────────────────────────────────────────

export type CalendarInfo = { id: string; name: string; primary: boolean; accessRole: string };

export type CalEvent = {
  id: string;
  iCalUID: string;
  calendarId: string;
  title: string;
  start: Date;
  end: Date;
  allDay: boolean;
  location: string | null;
  /** Odrzucone zaproszenie: nie liczy się do konfliktów. */
  declined: boolean;
  /** „Dostępny” w kalendarzu: nie blokuje czasu. */
  transparent: boolean;
  /** Wystąpienie serii: id całej serii (wydarzenia głównego), inaczej null. */
  recurringEventId: string | null;
};

/**
 * Wydarzenie do zmian: wiemy, czy ma gości (wtedy ostrzegamy, że nie dostaną powiadomienia).
 * Dla wydarzenia głównego serii `recurrence` to jego reguły (RRULE/EXDATE…), dla wystąpienia
 * `originalStart` to pierwotny początek tego wystąpienia w serii.
 */
export type EditableEvent = CalEvent & { guestCount: number; recurrence: string[] | null; originalStart: Date | null };

export type EventDetails = CalEvent & { attendees: { name: string; email: string }[]; description: string | null };

export type NewEvent = { title: string; start: Date; end: Date; /** Całodniowe: liczą się tylko daty (Warszawa), end to dzień po ostatnim. */ allDay?: boolean; location?: string | null; description?: string | null; recurrence?: string | null; guests?: string[] };

export type EventPatch = { title?: string; start?: Date; end?: Date; recurrence?: string[] };

export type Invitation = { id: string; calendarId: string; title: string; start: Date; end: Date; allDay: boolean; organizer: string };

export type CalendarCapabilities = {
  /** Reguły powtarzania (RRULE). */
  recurrence: boolean;
  /** Goście i zaproszenia wysyłane przez dostawcę. */
  guests: boolean;
  /** Odpowiadanie na zaproszenia (przyjmij/odrzuć). */
  respond: boolean;
};

export interface CalendarProvider {
  readonly id: ProviderId;
  readonly capabilities: CalendarCapabilities;
  listCalendars(): Promise<CalendarInfo[]>;
  listEvents(calendarId: string, from: Date, to: Date): Promise<CalEvent[]>;
  getEvent(calendarId: string, eventId: string): Promise<EditableEvent | null>;
  getEventDetails(calendarId: string, eventId: string): Promise<EventDetails | null>;
  insertEvent(calendarId: string, ev: NewEvent): Promise<EditableEvent | null>;
  /** notifyGuests: zmiana terminu spotkania z innym użytkownikiem, goście dostają aktualizację. */
  patchEvent(calendarId: string, eventId: string, patch: EventPatch, notifyGuests?: boolean): Promise<EditableEvent | null>;
  deleteEvent(calendarId: string, eventId: string, notifyGuests?: boolean): Promise<void>;
  /** Zwraca liczbę faktycznie dodanych gości. */
  addGuests(calendarId: string, eventId: string, emails: string[]): Promise<number>;
  insertMeetingWithGuest(calendarId: string, ev: NewEvent & { guestEmail: string }): Promise<EditableEvent | null>;
  listAttendees(calendarId: string, from: Date, to: Date): Promise<{ email: string; name: string }[]>;
  listInvitations(calendarId: string, from: Date, to: Date): Promise<Invitation[]>;
  respondToEvent(calendarId: string, eventId: string, response: "accepted" | "declined"): Promise<boolean>;
}

/** Podłączone konto gotowe do pracy: token już pobrany, poczta i kalendarz tego samego dostawcy. */
export type OpenedAccount = { provider: ProviderId; mail: MailProvider; calendar: CalendarProvider };

/**
 * Identyfikator wiadomości lub wątku od dostawcy, przysłany przez klienta. Gmail: krótkie [A-Za-z0-9_-];
 * Microsoft Graph: dłuższe base64 (także + / =). Dostawca i tak koduje je w adresie (encodeURIComponent).
 */
export const PROVIDER_ID_RE = /^[A-Za-z0-9_+/=-]{1,256}$/;
