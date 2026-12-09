export type Stage = "pre" | "google" | "full";

export type OAuthPending = {
  state: string;
  nonce: string;
  verifier: string;
  /** login = logowanie do aplikacji, connect = podłączenie konta danych (Gmail, Kalendarz). */
  purpose: "login" | "connect";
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
  publicKey: string; // base64url
  counter: number;
  transports: string[];
  deviceLabel: string;
  createdAt: Date;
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
  email: string;
  googleSub: string;
  label: string;
  color: string;
  token: EncryptedToken;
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
};

export const DEFAULT_SETTINGS: Settings = {
  vip: [],
  exclusions: { senders: [], domains: [], labels: [] },
  shortGapMinutes: 10,
};

export interface SettingsStore {
  get(): Promise<Settings>;
  put(s: Settings): Promise<void>;
}

export type Stores = {
  sessions: SessionStore;
  passkeys: PasskeyStore;
  accounts: AccountStore;
  settings: SettingsStore;
};
