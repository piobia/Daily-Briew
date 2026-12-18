import type { BriefRecord } from "../brief/types";

export type Stage = "pre" | "google" | "full";

export type OAuthPending = {
  state: string;
  nonce: string;
  verifier: string;
  /** login = logowanie do aplikacji, connect = podłączenie konta Google, connect-microsoft = konta Microsoft (etap 4). */
  purpose: "login" | "connect" | "connect-microsoft";
  /** Logowanie z linku weryfikacyjnego (zaakceptowany wniosek o konto): skrót tokenu z linku. */
  verify?: { uid: string; tokenHash: string } | null;
  createdAt: Date;
};

export type WebAuthnPending = {
  challenge: string;
  kind: "register" | "authenticate";
  createdAt: Date;
};

export type SessionRecord = {
  stage: Stage;
  email: string | null;
  /**
   * Użytkownik aplikacji, do którego należy sesja (od etapu wielu użytkowników).
   * Starsze sesje go nie mają: bramka ustala go wtedy z adresu albo przypisuje właścicielowi.
   */
  uid?: string | null;
  csrfToken: string;
  oauth: OAuthPending | null;
  webauthn: WebAuthnPending | null;
  createdAt: Date;
  lastSeenAt: Date;
  /** Twardy koniec życia sesji; pole TTL w Firestore. */
  expireAt: Date;
};

export type PasskeyRecord = {
  id: string; // credential ID (base64url)
  /** Właściciel passkeya. Brak w passkeyach sprzed etapu wielu użytkowników = właściciel aplikacji. */
  uid?: string;
  publicKey: string; // base64url
  counter: number;
  transports: string[];
  deviceLabel: string;
  createdAt: Date;
  /** Domena (RP ID), dla której powstał passkey. Brak = sprzed zmiany domeny (dailybriew). */
  rpId?: string;
};

export interface SessionStore {
  get(hash: string): Promise<SessionRecord | null>;
  create(hash: string, rec: SessionRecord): Promise<void>;
  update(hash: string, patch: Partial<SessionRecord>): Promise<void>;
  delete(hash: string): Promise<void>;
}

export interface PasskeyStore {
  list(): Promise<PasskeyRecord[]>;
  get(id: string): Promise<PasskeyRecord | null>;
  add(rec: PasskeyRecord): Promise<void>;
  updateCounter(id: string, counter: number): Promise<void>;
}

/** Refresh token zaszyfrowany kopertowo (AES-256-GCM, klucz danych opakowany w Cloud KMS). */
export type EncryptedToken = {
  ciphertext: string; // base64
  iv: string; // base64
  tag: string; // base64
  wrappedDek: string; // base64, szyfrogram KMS
  keyVersion: string; // nazwa wersji klucza KMS, która zaszyfrowała DEK
};

export type CalendarChoice = { id: string; name: string; primary: boolean; selected: boolean };

export type AccountRecord = {
  id: string;
  /** Dostawca poczty i kalendarza (etap 3). Brak: Google (konta sprzed etapu 3, bez migracji). */
  provider?: "google" | "microsoft";
  email: string;
  googleSub: string;
  label: string;
  color: string;
  token: EncryptedToken;
  /** Token sprzed kluczy użytkowników (etap 2b), trzymany do wycofania. Kasowany przy ponownym podłączeniu. */
  tokenV0?: EncryptedToken | null;
  grantedScopes: string[];
  calendars: CalendarChoice[];
  /** Nazwy etykiet Gmaila brane do briefu oprócz skrzynki odbiorczej. */
  gmailLabels: string[];
  /** Do modelu idzie tylko temat i nadawca, bez fragmentu i treści. */
  metadataOnly: boolean;
  status: "ok" | "needs_reconnect";
  lastBriefAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export interface AccountStore {
  list(): Promise<AccountRecord[]>;
  get(id: string): Promise<AccountRecord | null>;
  put(rec: AccountRecord): Promise<void>;
  update(id: string, patch: Partial<AccountRecord>): Promise<void>;
  delete(id: string): Promise<void>;
}

export type Settings = {
  /** Adresy (jan@firma.pl) albo całe domeny (@firma.pl), których maile są zawsze ważne. */
  vip: string[];
  /** Wykluczone maile nie trafiają do żadnej usługi zewnętrznej i nie są liczone w briefie. */
  exclusions: { senders: string[]; domains: string[]; labels: string[] };
  /** Próg „krótkiej przerwy” między spotkaniami w minutach. */
  shortGapMinutes: number;
  /** Model Claude piszący brief. */
  model: BriefModel;
  /** Ile dni trzymamy briefy w historii (1–30). */
  retentionDays: number;
  /** Pełna treść (do 4000 znaków) tylko dla ważnych maili, poza kontami „tylko metadane”. */
  fullContentEnabled: boolean;
  /** Docelowa długość skryptu mówionego w minutach. */
  scriptMinutes: number;
  /** Nagrywanie briefu głosem Speechify (etap 5). Wyłączone = tylko głos przeglądarki. */
  audioEnabled: boolean;
  /** Głos Speechify (id z listy głosów polskich). */
  voiceId: string;
  /** Głos Speechify do angielskiej wersji briefu. */
  voiceIdEn: string;
  /** Model asystenta (komendy głosowe i pisane). */
  assistantModel: AssistantModel;
  /** Automatyczne przypomnienia z harmonogramu (Cloud Scheduler co 5 minut). */
  extras: Extras;
  /** Po logowaniu Google wymagany jeszcze passkey (wyłączone: samo Google, passkey to druga droga). */
  requirePasskey: boolean;
  /** Moja stopka do maili wysyłanych z aplikacji i szkiców odpowiedzi; pusta = domyślny podpis. */
  mailSignature: string;
};

export type Extras = {
  /** Raz dziennie: powiadomienie o ważnych mailach bez Twojej odpowiedzi od `days` dni. */
  followUp: { enabled: boolean; days: number; time: string };
  /** Powiadomienie `minutes` minut przed spotkaniem z krótką notatką do odsłuchania. */
  meetingNote: { enabled: boolean; minutes: number };
  /** W piątek o `time`: brief tygodniowy (maile z 7 dni i plan na przyszły tydzień). */
  weekly: { enabled: boolean; time: string };
};

export const DEFAULT_EXTRAS: Extras = {
  followUp: { enabled: true, days: 3, time: "09:00" },
  meetingNote: { enabled: true, minutes: 10 },
  weekly: { enabled: true, time: "15:00" },
};

/** Ustawienia zapisane przed dodaniem przypomnień dostają brakujące pola z wartości domyślnych. */
export function withDefaults(data: Partial<Settings>): Settings {
  const ex = (data.extras ?? {}) as Partial<Extras>;
  return {
    ...DEFAULT_SETTINGS,
    ...data,
    exclusions: { ...DEFAULT_SETTINGS.exclusions, ...(data.exclusions ?? {}) },
    extras: {
      followUp: { ...DEFAULT_EXTRAS.followUp, ...(ex.followUp ?? {}) },
      meetingNote: { ...DEFAULT_EXTRAS.meetingNote, ...(ex.meetingNote ?? {}) },
      weekly: { ...DEFAULT_EXTRAS.weekly, ...(ex.weekly ?? {}) },
    },
  };
}

export const BRIEF_MODELS = ["claude-sonnet-5-5", "claude-haiku-5-5"] as const;
export const ASSISTANT_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5"] as const;
export type AssistantModel = (typeof ASSISTANT_MODELS)[number];
export type BriefModel = (typeof BRIEF_MODELS)[number];

export const DEFAULT_SETTINGS: Settings = {
  vip: [],
  exclusions: { senders: [], domains: [], labels: [] },
  shortGapMinutes: 10,
  model: "claude-sonnet-5-5",
  retentionDays: 14,
  fullContentEnabled: false,
  scriptMinutes: 3,
  audioEnabled: true,
  voiceId: "kajetan",
  voiceIdEn: "george",
  assistantModel: "claude-opus-5-5",
  extras: DEFAULT_EXTRAS,
  requirePasskey: false,
  mailSignature: "",
};

export interface SettingsStore {
  get(): Promise<Settings>;
  put(s: Settings): Promise<void>;
}

export type RunStatus = "queued" | "generating" | "done" | "failed";

/** Jeden przebieg generowania. Klucz: {slotId}_{data} albo manual_{minuta}. */
export type RunRecord = {
  id: string;
  briefId: string;
  status: RunStatus;
  attempts: number;
  /** Do kiedy przebieg jest „zajęty” przez instancję, która go generuje. */
  leaseUntil: Date | null;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  expireAt: Date;
};

export interface RunStore {
  /** Tworzy przebieg; false, gdy już istnieje (idempotencja). */
  create(rec: RunRecord): Promise<boolean>;
  get(id: string): Promise<RunRecord | null>;
  /** Przejmuje przebieg do generowania (transakcja). null, gdy już skończony albo zajęty. */
  claim(id: string, now: Date, leaseMs: number): Promise<RunRecord | null>;
  update(id: string, patch: Partial<RunRecord>): Promise<void>;
  clear(): Promise<number>;
}

export interface BriefStore {
  create(rec: BriefRecord): Promise<void>;
  get(id: string): Promise<BriefRecord | null>;
  /** Najnowsze najpierw. cursor = createdAt ostatniego elementu poprzedniej strony (ms). */
  list(p: { limit: number; before?: Date; now: Date }): Promise<BriefRecord[]>;
  update(id: string, patch: Partial<BriefRecord>): Promise<void>;
  /** „Wyczyść wszystko”. */
  clear(): Promise<number>;
}

/** Typ briefu w slocie: pełny, sam kalendarz albo tylko maile od poprzedniego briefu. */
export type BriefKind = "full" | "calendar" | "new_mail" | "weekly";

export type SlotRecord = {
  id: string;
  label: string;
  /** Godzina lokalna (Europe/Warsaw) w formacie GG:MM. */
  time: string;
  /** Dni tygodnia 1–7 (poniedziałek = 1). */
  days: number[];
  enabled: boolean;
  type: BriefKind;
  /** Okno maili w godzinach (dla „full”; „new_mail” bierze maile od poprzedniego briefu). */
  windowHours: number;
  createdAt: Date;
};

export interface SlotStore {
  list(): Promise<SlotRecord[]>;
  get(id: string): Promise<SlotRecord | null>;
  put(rec: SlotRecord): Promise<void>;
  delete(id: string): Promise<void>;
}

/** Subskrypcja Web Push jednego urządzenia. Id = sha256(endpoint). */
export type PushSubscriptionRecord = {
  id: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  deviceLabel: string;
  createdAt: Date;
  lastOkAt: Date | null;
};

export interface PushStore {
  list(): Promise<PushSubscriptionRecord[]>;
  put(rec: PushSubscriptionRecord): Promise<void>;
  update(id: string, patch: Partial<PushSubscriptionRecord>): Promise<void>;
  delete(id: string): Promise<void>;
}

/** Użytkownik aplikacji (przestrzeń users/{id}). Adresy służą tylko do logowania. */
export type UserRecord = {
  id: string;
  /** Adresy logowania przypisane do tego użytkownika (małymi literami). */
  emails: string[];
  role: "owner" | "user";
  /** Flagi funkcji. pers = pełna wersja aplikacji (dziś tylko właściciel). */
  features: { pers: boolean };
  createdAt: Date;
  /**
   * Stan konta (zakładanie kont przez innych). Brak = aktywne (właściciel, osoby testowe, konta sprzed zmiany).
   * invited = wniosek zaakceptowany, czeka na kliknięcie linku z maila; blocked = zablokowane przez właściciela.
   */
  status?: UserStatus;
  /** Dane z formularza rejestracji (tylko konta założone przez formularz). */
  profile?: UserProfile | null;
  /** Które wersje polityki prywatności i regulaminu osoba zaakceptowała i kiedy. */
  consents?: Consents | null;
  /** Link weryfikacyjny po akceptacji wniosku: tylko skrót tokenu i termin ważności. */
  verify?: { tokenHash: string; expireAt: Date } | null;
  verifiedAt?: Date | null;
  blockedAt?: Date | null;
  /** Ostatnia aktywność (zapisywana najwyżej raz na godzinę). */
  lastActiveAt?: Date | null;
};

export type UserStatus = "active" | "invited" | "blocked";
export type UserProfile = { firstName: string; lastName: string; phone: string | null; company: string | null };
export type Consents = { privacyVersion: string; termsVersion: string; at: Date };

export interface UserStore {
  get(id: string): Promise<UserRecord | null>;
  findByEmail(email: string): Promise<UserRecord | null>;
  list(): Promise<UserRecord[]>;
  put(rec: UserRecord): Promise<void>;
  update(id: string, patch: Partial<UserRecord>): Promise<void>;
  /** Usuwa użytkownika razem z całą jego przestrzenią danych (users/{id}/…). */
  deleteAll(id: string): Promise<void>;
}

/** Wniosek o konto z formularza. Id = skrót adresu (jeden otwarty wniosek na adres). */
export type RegistrationRecord = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  company: string | null;
  purpose: string | null;
  consents: Consents;
  createdAt: Date;
  /** Nierozpatrzony wniosek znika sam po tym terminie (pole TTL). */
  expireAt: Date;
};

export interface RegistrationStore {
  list(): Promise<RegistrationRecord[]>;
  get(id: string): Promise<RegistrationRecord | null>;
  /** false, gdy wniosek z tym id już jest. */
  create(rec: RegistrationRecord): Promise<boolean>;
  delete(id: string): Promise<void>;
}

/** Ustawienia zakładania kont (meta/registration), zmienia je tylko właściciel. */
export type RegistrationConfig = { open: boolean; maxUsers: number };
export interface RegistrationConfigStore {
  get(): Promise<RegistrationConfig | null>;
  put(c: RegistrationConfig): Promise<void>;
}

/** Dzienne zużycie jednego użytkownika (usage/{uid}_{dzień}). Same liczby, bez treści. */
export type UsageKind = "briefs" | "audioSeconds" | "questions";
export type UsageRecord = Record<UsageKind, number>;
export const emptyUsage = (): UsageRecord => ({ briefs: 0, audioSeconds: 0, questions: 0 });
export interface UsageStore {
  get(uid: string, day: string): Promise<UsageRecord>;
  /** Dolicza `amount` i zwraca stan po doliczeniu. */
  add(uid: string, day: string, kind: UsageKind, amount: number, expireAt: Date): Promise<UsageRecord>;
}

/** Passkeye leżą we wspólnej kolekcji (logowanie samym passkeyem nie zna jeszcze użytkownika). */
export interface GlobalPasskeyStore extends PasskeyStore {
  listFor(uid: string, includeLegacy: boolean): Promise<PasskeyRecord[]>;
  /** Usunięcie konta: wszystkie passkeye tego użytkownika. */
  deleteFor(uid: string): Promise<number>;
}

/** Skrót tokenu z linku do spotkania → użytkownik, do którego należy prośba (strona publiczna). */
export interface MeetingIndexStore {
  get(tokenHash: string): Promise<string | null>;
  put(tokenHash: string, uid: string, expireAt: Date): Promise<void>;
}

/** Układ danych: legacy = stare kolekcje na najwyższym poziomie (jeden użytkownik), users = users/{uid}/…. */
export type DataLayout = "legacy" | "users";
export interface LayoutStore {
  get(): Promise<DataLayout | null>;
  set(layout: DataLayout): Promise<void>;
}

/** Magazyny wspólne dla wszystkich użytkowników. Nie zawierają treści żadnego użytkownika. */
export type GlobalStores = {
  sessions: SessionStore;
  limits: RateLimitStore;
  passkeys: GlobalPasskeyStore;
  users: UserStore;
  meetingIndex: MeetingIndexStore;
  layout: LayoutStore;
  registrations: RegistrationStore;
  registrationConfig: RegistrationConfigStore;
  usage: UsageStore;
};

/**
 * Dostęp do danych. Magazyny konkretnego użytkownika daje wyłącznie forUser(uid),
 * a uid pochodzi zawsze z sesji albo z zadania podpisanego przez Google, nigdy od klienta.
 */
export interface DataHub {
  global: GlobalStores;
  forUser(uid: string): Promise<Stores>;
}

export type Stores = {
  sessions: SessionStore;
  passkeys: PasskeyStore;
  accounts: AccountStore;
  settings: SettingsStore;
  runs: RunStore;
  briefs: BriefStore;
  slots: SlotStore;
  actions: PendingActionStore;
  conversations: ConversationStore;
  push: PushStore;
  limits: RateLimitStore;
  notices: NoticeStore;
  meetings: MeetingStore;
  notes: NoteStore;
  timings: TimingStore;
  invites: InviteStore;
  mailEvents: MailEventStore;
};

/** Stan zaproszenia między użytkownikami aplikacji (ten sam u organizatora i u zaproszonego). */
export type InviteStatus = "pending" | "confirmed" | "change_requested" | "declined" | "cancelled";

/** Prośba o inny termin: zaproszony prosi, organizator zatwierdza albo zostawia obecny. */
export type ChangeRequest = { start: string; end: string; note: string | null; at: Date };

/**
 * Zaproszenie na spotkanie między dwoma użytkownikami aplikacji. Każda strona ma własną kopię
 * w swoich danych (users/{uid}/invites/{id}, ten sam id), więc nikt nie czyta cudzych kolekcji.
 * Termin zmienia wyłącznie organizator; zaproszony może tylko poprosić o zmianę.
 */
export type InviteRecord = {
  id: string;
  role: "organizer" | "invitee";
  /** Druga strona: jej użytkownik i adres. */
  peerUid: string;
  peerEmail: string;
  /** Mój adres w tym zaproszeniu (konto organizatora albo adres zaproszonego). */
  myEmail: string;
  title: string;
  start: string;
  end: string;
  agenda: string | null;
  status: InviteStatus;
  /** Stan sprzed prośby o zmianę: wraca po „Zostaw obecny termin” albo wycofaniu prośby. */
  baseStatus: "pending" | "confirmed";
  change: ChangeRequest | null;
  /** Wiadomość przy odmowie. */
  note: string | null;
  /** Wpis w kalendarzu organizatora (u zaproszonego tylko eventId: ta sama pozycja z zaproszenia Google). */
  event: { accountId: string; calendarId: string; eventId: string } | null;
  eventId: string | null;
  createdAt: Date;
  updatedAt: Date;
  expireAt: Date;
};

export interface InviteStore {
  list(): Promise<InviteRecord[]>;
  get(id: string): Promise<InviteRecord | null>;
  put(rec: InviteRecord): Promise<void>;
  update(id: string, patch: Partial<InviteRecord>): Promise<void>;
  delete(id: string): Promise<void>;
}

/**
 * Wydarzenie wyłuskane z maila (sekcja „Z maili” w Zaproszeniach). To tylko propozycja:
 * do kalendarza trafia wyłącznie po „Dodaj do kalendarza”. Bez treści maila: tylko temat i nadawca.
 */
export type MailEventStatus = "new" | "added" | "skipped";

export type MailEventRecord = {
  id: string;
  accountId: string;
  messageId: string;
  threadId: string;
  /** Nadawca (imię albo adres) i temat maila, z którego pochodzi propozycja. */
  from: string;
  subject: string;
  title: string;
  /** Całodniowe: start o północy (Warszawa), end o północy następnego dnia. */
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  /** Druga osoba z wątku: nadawca i dane ze stopki (tylko to, co jest w mailu). Starsze wpisy nie mają pola. */
  contact?: { name: string | null; email: string | null; phone: string | null; company: string | null } | null;
  status: MailEventStatus;
  /** Wpis utworzony po „Dodaj do kalendarza”. */
  added: { accountId: string; calendarId: string; eventId: string } | null;
  createdAt: Date;
  updatedAt: Date;
  /** Dzień po wydarzeniu (TTL w Firestore). */
  expireAt: Date;
};

export interface MailEventStore {
  list(): Promise<MailEventRecord[]>;
  get(id: string): Promise<MailEventRecord | null>;
  put(rec: MailEventRecord): Promise<void>;
  update(id: string, patch: Partial<MailEventRecord>): Promise<void>;
  delete(id: string): Promise<void>;
}

/** Notatka (myśl, zadanie) w zakładce „Notatki”. Bez terminu ważności: zostaje, aż ją usuniesz. */
export type NoteRecord = {
  id: string;
  text: string;
  done: boolean;
  createdAt: Date;
  updatedAt: Date;
  doneAt: Date | null;
  /** W archiwum: znika z listy, ale można ją przywrócić. Starsze notatki nie mają tego pola. */
  archived?: boolean;
  archivedAt?: Date | null;
};

export interface NoteStore {
  list(): Promise<NoteRecord[]>;
  get(id: string): Promise<NoteRecord | null>;
  put(rec: NoteRecord): Promise<void>;
  update(id: string, patch: Partial<NoteRecord>): Promise<void>;
  delete(id: string): Promise<void>;
}

/**
 * Czasy jednej odpowiedzi asystenta (ms), do szukania opóźnień. Bez treści poleceń i odpowiedzi.
 * null = ten etap nie wystąpił albo nie dało się go zmierzyć (np. rozpoznawanie na urządzeniu).
 */
export type TimingRecord = {
  id: string;
  createdAt: Date;
  /** Rozpoznawanie mowy: local (na urządzeniu), server (Speech-to-Text) albo typed (wpisane). */
  sttMode: "local" | "server" | "typed";
  /** Od końca nagrania do tekstu. */
  sttMs: number | null;
  /** Żądanie /api/command widziane z telefonu (z siecią). */
  requestMs: number | null;
  /** Na serwerze: przygotowanie (rozmowa, ustawienia, kalendarz na 3 dni). */
  prepMs: number | null;
  /** Na serwerze: każde wywołanie modelu po kolei. */
  modelMs: number[];
  /** Na serwerze: narzędzia (Google, notatki) łącznie. */
  toolsMs: number | null;
  /** Na serwerze: zapis rozmowy. */
  saveMs: number | null;
  /** Od wysłania tekstu do lektora do pierwszego dźwięku. */
  ttsMs: number | null;
  /** Od końca nagrania (albo wysłania) do pierwszego dźwięku: to, co słyszysz jako czekanie. */
  totalMs: number | null;
  /** Pierwsze żądanie nowego serwera (zimny start). */
  cold: boolean;
  model: string;
  steps: number;
};

export interface TimingStore {
  list(): Promise<TimingRecord[]>;
  get(id: string): Promise<TimingRecord | null>;
  put(rec: TimingRecord): Promise<void>;
  update(id: string, patch: Partial<TimingRecord>): Promise<void>;
  delete(id: string): Promise<void>;
}

/** Okno czasu w ISO (UTC). */
export type TimeRange = { start: string; end: string };

/**
 * Prośba o termin spotkania. id = skrót SHA-256 tokenu z linku (sam token jest tylko w mailu),
 * więc z bazy nie da się odtworzyć linku. Druga osoba widzi wyłącznie `offered`.
 */
export type MeetingRecord = {
  id: string;
  /** Konto, z którego idzie mail i w którego kalendarzu powstaje wpis. */
  accountId: string;
  inviteeEmail: string;
  title: string;
  minutes: number;
  /** Proponowane początki (Twoje wolne okna), najwyżej 40. */
  offered: TimeRange[];
  /** Terminy zaznaczone przez drugą osobę (podzbiór offered). */
  picked: TimeRange[];
  inviteeNote: string | null;
  status: "draft" | "sent" | "answered" | "booked" | "cancelled";
  booked: TimeRange | null;
  /** Wpis w moim kalendarzu po umówieniu (starsze rekordy go nie mają: szukamy po czasie i tytule). */
  bookedEvent?: { calendarId: string; eventId: string | null; title: string; guest?: boolean } | null;
  /** Nowa prośba po „Przełóż”: id umówionego spotkania, którego wpis zniknie po wyborze nowego terminu. */
  rescheduleOf?: string | null;
  /** Kiedy poszło przypomnienie do drugiej osoby. */
  remindedAt?: Date | null;
  /** Opis / agenda (widzi go druga osoba: w mailu i na stronie wyboru terminu). */
  agenda?: string | null;
  /** Plik agendy w magazynie plików (agenda/{id}); dołączany do maila z prośbą. */
  attachment?: AgendaFile | null;
  /** Umówione spotkanie: druga osoba (z linku) prosi o inny termin z listy propozycji. */
  change?: ChangeRequest | null;
  createdAt: Date;
  updatedAt: Date;
  expireAt: Date;
};

export type AgendaFile = { id: string; name: string; type: string; size: number };

export interface MeetingStore {
  list(): Promise<MeetingRecord[]>;
  get(id: string): Promise<MeetingRecord | null>;
  put(rec: MeetingRecord): Promise<void>;
  update(id: string, patch: Partial<MeetingRecord>): Promise<void>;
  delete(id: string): Promise<void>;
}

/** Znaczniki „to przypomnienie już poszło” (np. notatka do konkretnego spotkania). */
export interface NoticeStore {
  /** true przy pierwszym wywołaniu dla danego id; kolejne zwracają false. */
  claim(id: string, expireAt: Date): Promise<boolean>;
  /** Zwalnia znacznik (np. mail, na który nie starczyło limitu, ma wrócić przy następnym sprawdzeniu). */
  release(id: string): Promise<void>;
}

/** Licznik żądań w oknie czasowym (limity żądań, etap 7). Klucz nie zawiera danych osobowych. */
export interface RateLimitStore {
  /** Dolicza jedno żądanie i zwraca liczbę żądań w bieżącym oknie. */
  hit(key: string, windowMs: number, now: Date): Promise<number>;
}

/** Narzędzia zapisu, które tworzą oczekujące akcje (etap 6). */
export type ActionTool = "create_event" | "update_event" | "delete_event" | "create_reply_draft" | "trash_email" | "send_meeting_request" | "book_meeting" | "cancel_meeting" | "cancel_request" | "remind_meeting";
export type ActionStatus = "pending" | "executing" | "done" | "failed" | "rejected";

/**
 * Oczekująca akcja: model może ją tylko zaproponować. Wykonuje ją wyłącznie
 * POST /api/actions/{id}/confirm z tej samej sesji, przed terminem ważności.
 */
export type PendingActionRecord = {
  id: string;
  tool: ActionTool;
  accountId: string;
  /** Sprawdzone argumenty (Zod) w postaci gotowej do wykonania. */
  args: Record<string, unknown>;
  /** Opis do potwierdzenia, zbudowany przez serwer z argumentów (nie przez model). */
  summary: string;
  /** Ostrzeżenie, np. „spotkanie ma gości, nie dostaną powiadomienia”. */
  warning: string | null;
  destructive: boolean;
  confirmationsNeeded: 1 | 2;
  confirmationsGiven: number;
  status: ActionStatus;
  sessionHash: string;
  conversationId: string;
  result: string | null;
  createdAt: Date;
  expireAt: Date;
  /** Starsze propozycje tego samego wpisu, które ta zastąpiła (ekran usuwa ich karty). */
  replaces?: string[];
};

export interface PendingActionStore {
  create(rec: PendingActionRecord): Promise<void>;
  get(id: string): Promise<PendingActionRecord | null>;
  /**
   * Atomowa zmiana (transakcja): `check` dostaje aktualny rekord i zwraca łatkę albo
   * powód odmowy. Dzięki temu podwójne kliknięcie nie wykona akcji dwa razy.
   */
  transition(id: string, check: (r: PendingActionRecord) => Partial<PendingActionRecord> | { refuse: string }): Promise<
    { ok: true; record: PendingActionRecord } | { ok: false; reason: string }
  >;
  update(id: string, patch: Partial<PendingActionRecord>): Promise<void>;
  clear(): Promise<number>;
}

/** Rozmowa z modelem (komendy głosowe), ważna 24 godziny. */
export type ConversationRecord = {
  id: string;
  sessionHash: string;
  /** Wiadomości API Claude jako JSON (zagnieżdżone tablice nie mieszczą się w Firestore). */
  messagesJson: string;
  /** Krótkie odnośniki e1, m1 → wydarzenie/mail (zostają na serwerze). */
  refsJson: string;
  /** Akcje zaproponowane w tej rozmowie (model widzi potem, czy je wykonano). */
  actionIds: string[];
  createdAt: Date;
  updatedAt: Date;
  expireAt: Date;
};

export interface ConversationStore {
  get(id: string): Promise<ConversationRecord | null>;
  put(rec: ConversationRecord): Promise<void>;
  clear(): Promise<number>;
}
