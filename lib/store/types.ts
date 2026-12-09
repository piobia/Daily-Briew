export type Stage = "pre" | "google" | "full";

export type OAuthPending = {
  state: string;
  nonce: string;
  verifier: string;
  purpose: "login";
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

export type Stores = { sessions: SessionStore; passkeys: PasskeyStore };
