import { Firestore, Timestamp, type CollectionReference, type DocumentReference } from "@google-cloud/firestore";
import type { BriefRecord } from "../brief/types";
import {
  withDefaults,
  type MeetingRecord,
  type MeetingStore,
  type NoteRecord,
  type NoteStore,
  type TimingRecord,
  type TimingStore,
  type NoticeStore,
  type AccountRecord,
  type AccountStore,
  type PasskeyRecord,
  type BriefStore,
  type PasskeyStore,
  type GlobalPasskeyStore,
  type GlobalStores,
  type DataHub,
  type DataLayout,
  type LayoutStore,
  type MeetingIndexStore,
  type UserRecord,
  type UserStore,
  type RegistrationConfig,
  type RegistrationConfigStore,
  type RegistrationRecord,
  type RegistrationStore,
  type UsageKind,
  type UsageRecord,
  type UsageStore,
  emptyUsage,
  type PushStore,
  type RateLimitStore,
  type PushSubscriptionRecord,
  type SlotRecord,
  type SlotStore,
  type RunRecord,
  type RunStore,
  type SessionRecord,
  type SessionStore,
  type Settings,
  type SettingsStore,
  type Stores,
  type ConversationRecord,
  type ConversationStore,
  type PendingActionRecord,
  type PendingActionStore,
  type InviteRecord,
  type InviteStore,
  type MailEventRecord,
  type MailEventStore,
} from "./types";
import { layeredHub, scopedPasskeys } from "./hub";

/** Miejsce kolekcji użytkownika: cała baza (układ „legacy”) albo dokument users/{uid}. */
type Root = Firestore | DocumentReference;

/** Zamienia Timestampy Firestore z powrotem na Date (rekurencyjnie, płytko po obiektach). */
function revive<T>(value: unknown): T {
  if (value instanceof Timestamp) return value.toDate() as T;
  if (Array.isArray(value)) return value.map((v) => revive(v)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = revive(v);
    return out as T;
  }
  return value as T;
}

/** Usuwa wszystkie dokumenty kolekcji partiami po 400 („Wyczyść wszystko”). */
async function clearCollection(db: Firestore, col: CollectionReference): Promise<number> {
  let total = 0;
  for (;;) {
    const snap = await col.limit(400).get();
    if (snap.empty) return total;
    const batch = db.batch();
    for (const d of snap.docs) batch.delete(d.ref);
    await batch.commit();
    total += snap.size;
  }
}

class FirestoreSessionStore implements SessionStore {
  constructor(private db: Firestore) {}
  private ref(hash: string) {
    return this.db.collection("sessions").doc(hash);
  }
  async get(hash: string) {
    const snap = await this.ref(hash).get();
    return snap.exists ? revive<SessionRecord>(snap.data()) : null;
  }
  async create(hash: string, rec: SessionRecord) {
    await this.ref(hash).create(rec);
  }
  async update(hash: string, patch: Partial<SessionRecord>) {
    await this.ref(hash).update(patch);
  }
  async delete(hash: string) {
    await this.ref(hash).delete();
  }
}

class FirestorePasskeyStore implements GlobalPasskeyStore {
  constructor(private db: Firestore) {}
  private col() {
    return this.db.collection("passkeys");
  }
  async list() {
    const snap = await this.col().get();
    return snap.docs.map((d) => revive<PasskeyRecord>(d.data()));
  }
  async get(id: string) {
    const snap = await this.col().doc(id).get();
    return snap.exists ? revive<PasskeyRecord>(snap.data()) : null;
  }
  async add(rec: PasskeyRecord) {
    await this.col().doc(rec.id).create(rec);
  }
  async updateCounter(id: string, counter: number) {
    await this.col().doc(id).update({ counter });
  }
  async listFor(uid: string, includeLegacy: boolean) {
    return (await this.list()).filter((p) => p.uid === uid || (includeLegacy && !p.uid));
  }
  async deleteFor(uid: string) {
    const snap = await this.col().where("uid", "==", uid).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
    return snap.size;
  }
}

class FirestoreAccountStore implements AccountStore {
  constructor(
    private db: Firestore,
    private root: Root,
  ) {}
  private col() {
    return this.root.collection("accounts");
  }
  async list() {
    const snap = await this.col().orderBy("createdAt").get();
    return snap.docs.map((d) => revive<AccountRecord>(d.data()));
  }
  async get(id: string) {
    const snap = await this.col().doc(id).get();
    return snap.exists ? revive<AccountRecord>(snap.data()) : null;
  }
  async put(rec: AccountRecord) {
    await this.col().doc(rec.id).set(rec);
  }
  async update(id: string, patch: Partial<AccountRecord>) {
    await this.col().doc(id).update(patch);
  }
  async delete(id: string) {
    await this.col().doc(id).delete();
  }
}

class FirestoreSettingsStore implements SettingsStore {
  constructor(
    private db: Firestore,
    private root: Root,
  ) {}
  private ref() {
    return this.root.collection("config").doc("settings");
  }
  async get(): Promise<Settings> {
    const snap = await this.ref().get();
    const data = snap.exists ? revive<Partial<Settings>>(snap.data()) : {};
    return withDefaults(data);
  }
  async put(s: Settings) {
    // merge: w tym samym dokumencie kolejne etapy dopiszą swoje pola (model, głos, retencja).
    await this.ref().set(s, { merge: true });
  }
}

/** Kod Firestore dla „dokument już istnieje”. */
const ALREADY_EXISTS = 6;

class FirestoreRunStore implements RunStore {
  async clear() {
    return clearCollection(this.db, this.root.collection("runs"));
  }
  constructor(
    private db: Firestore,
    private root: Root,
  ) {}
  private ref(id: string) {
    return this.root.collection("runs").doc(id);
  }
  async create(rec: RunRecord) {
    try {
      await this.ref(rec.id).create(rec);
      return true;
    } catch (err) {
      if ((err as { code?: number }).code === ALREADY_EXISTS) return false;
      throw err;
    }
  }
  async get(id: string) {
    const snap = await this.ref(id).get();
    return snap.exists ? revive<RunRecord>(snap.data()) : null;
  }
  async claim(id: string, now: Date, leaseMs: number) {
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(this.ref(id));
      if (!snap.exists) return null;
      const r = revive<RunRecord>(snap.data());
      if (r.status === "done" || r.status === "failed") return null;
      if (r.status === "generating" && r.leaseUntil && r.leaseUntil > now) return null;
      const patch = { status: "generating" as const, attempts: r.attempts + 1, leaseUntil: new Date(now.getTime() + leaseMs), updatedAt: now };
      tx.update(this.ref(id), patch);
      return { ...r, ...patch };
    });
  }
  async update(id: string, patch: Partial<RunRecord>) {
    await this.ref(id).update(patch);
  }
}

class FirestoreBriefStore implements BriefStore {
  async clear() {
    return clearCollection(this.db, this.root.collection("briefs"));
  }
  constructor(
    private db: Firestore,
    private root: Root,
  ) {}
  private col() {
    return this.root.collection("briefs");
  }
  async create(rec: BriefRecord) {
    await this.col().doc(rec.id).create(rec);
  }
  async get(id: string) {
    const snap = await this.col().doc(id).get();
    return snap.exists ? revive<BriefRecord>(snap.data()) : null;
  }
  async list(p: { limit: number; before?: Date; now: Date }) {
    let q = this.col().orderBy("createdAt", "desc");
    if (p.before) q = q.where("createdAt", "<", p.before);
    // TTL Firestore kasuje z opóźnieniem, więc wygasłe odfiltrowujemy sami.
    const snap = await q.limit(p.limit * 2).get();
    return snap.docs
      .map((d) => revive<BriefRecord>(d.data()))
      .filter((r) => r.expireAt > p.now)
      .slice(0, p.limit);
  }
  async update(id: string, patch: Partial<BriefRecord>) {
    await this.col().doc(id).update(patch);
  }
}

class FirestoreDocs<T extends { id: string }> {
  constructor(
    private root: Root,
    private name: string,
  ) {}
  protected col() {
    return this.root.collection(this.name);
  }
  async list() {
    const snap = await this.col().orderBy("createdAt").get();
    return snap.docs.map((d) => revive<T>(d.data()));
  }
  async get(id: string) {
    const snap = await this.col().doc(id).get();
    return snap.exists ? revive<T>(snap.data()) : null;
  }
  async put(rec: T) {
    await this.col().doc(rec.id).set(rec);
  }
  async update(id: string, patch: Partial<T>) {
    await this.col().doc(id).update(patch);
  }
  async delete(id: string) {
    await this.col().doc(id).delete();
  }
}

class FirestorePendingActionStore implements PendingActionStore {
  async clear() {
    return clearCollection(this.db, this.root.collection("pendingActions"));
  }
  constructor(
    private db: Firestore,
    private root: Root,
  ) {}
  private ref(id: string) {
    return this.root.collection("pendingActions").doc(id);
  }
  async create(rec: PendingActionRecord) {
    await this.ref(rec.id).create(rec);
  }
  async get(id: string) {
    const snap = await this.ref(id).get();
    return snap.exists ? revive<PendingActionRecord>(snap.data()) : null;
  }
  async transition(id: string, check: (r: PendingActionRecord) => Partial<PendingActionRecord> | { refuse: string }) {
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(this.ref(id));
      if (!snap.exists) return { ok: false as const, reason: "not-found" };
      const r = revive<PendingActionRecord>(snap.data());
      const res = check(r);
      if ("refuse" in res) return { ok: false as const, reason: String(res.refuse) };
      tx.update(this.ref(id), res);
      return { ok: true as const, record: { ...r, ...res } as PendingActionRecord };
    });
  }
  async update(id: string, patch: Partial<PendingActionRecord>) {
    await this.ref(id).update(patch);
  }
}

class FirestoreConversationStore implements ConversationStore {
  async clear() {
    return clearCollection(this.db, this.root.collection("conversations"));
  }
  constructor(
    private db: Firestore,
    private root: Root,
  ) {}
  private ref(id: string) {
    return this.root.collection("conversations").doc(id);
  }
  async get(id: string) {
    const snap = await this.ref(id).get();
    return snap.exists ? revive<ConversationRecord>(snap.data()) : null;
  }
  async put(rec: ConversationRecord) {
    await this.ref(rec.id).set(rec);
  }
}

/** Licznik w dokumencie rateLimits/{klucz}:{okno}; TTL Firestore kasuje stare okna (expireAt). */
class FirestoreRateLimitStore implements RateLimitStore {
  constructor(private db: Firestore) {}
  async hit(key: string, windowMs: number, now: Date) {
    const window = Math.floor(now.getTime() / windowMs);
    const ref = this.db.collection("rateLimits").doc(`${key}:${window}`);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const count = ((snap.exists ? (snap.data()?.count as number) : 0) ?? 0) + 1;
      tx.set(ref, { count, expireAt: new Date((window + 2) * windowMs) });
      return count;
    });
  }
}

/** notices/{id}: create() nie powiedzie się, gdy znacznik już jest. TTL kasuje stare (expireAt). */
class FirestoreNoticeStore implements NoticeStore {
  constructor(
    private db: Firestore,
    private root: Root,
  ) {}
  async claim(id: string, expireAt: Date) {
    try {
      await this.root.collection("notices").doc(id).create({ expireAt });
      return true;
    } catch (err) {
      if ((err as { code?: number }).code === ALREADY_EXISTS) return false;
      throw err;
    }
  }
  async release(id: string) {
    await this.root.collection("notices").doc(id).delete();
  }
}

let db: Firestore | null = null;

/** Nazwa bazy z env; brak = baza domyślna (produkcja). Błędna nazwa zatrzymuje start, zamiast cicho trafić do produkcji. */
export function firestoreDatabaseId(env: Record<string, string | undefined>): string {
  const v = env.FIRESTORE_DATABASE?.trim();
  if (!v) return "(default)";
  if (!/^[a-z][a-z0-9-]{2,62}$|^\(default\)$/.test(v)) throw new Error("FIRESTORE_DATABASE: niepoprawna nazwa bazy");
  return v;
}
export function firestore(): Firestore {
  // Projekt i dane logowania pochodzą z Cloud Run (ADC) albo z emulatora
  // (FIRESTORE_EMULATOR_HOST + GCLOUD_PROJECT) przy pracy lokalnej.
  // FIRESTORE_DATABASE wybiera bazę: środowisko testowe używa bazy „test”, produkcja domyślnej.
  if (!db) db = new Firestore({ ignoreUndefinedProperties: true, databaseId: firestoreDatabaseId(process.env) });
  return db;
}

class FirestoreUserStore implements UserStore {
  constructor(private db: Firestore) {}
  private col() {
    return this.db.collection("users");
  }
  async get(id: string) {
    const snap = await this.col().doc(id).get();
    return snap.exists ? { ...revive<UserRecord>(snap.data()), id: snap.id } : null;
  }
  async findByEmail(email: string) {
    const snap = await this.col().where("emails", "array-contains", email.trim().toLowerCase()).limit(1).get();
    return snap.empty ? null : { ...revive<UserRecord>(snap.docs[0].data()), id: snap.docs[0].id };
  }
  async list() {
    const snap = await this.col().get();
    return snap.docs.map((d) => ({ ...revive<UserRecord>(d.data()), id: d.id }));
  }
  async put(rec: UserRecord) {
    await this.col().doc(rec.id).set(rec);
  }
  async update(id: string, patch: Partial<UserRecord>) {
    const { id: _id, ...rest } = patch;
    void _id;
    await this.col().doc(id).set(rest, { merge: true });
  }
  async deleteAll(id: string) {
    // Dokument użytkownika razem ze wszystkimi podkolekcjami (briefy, konta, notatki…).
    await this.db.recursiveDelete(this.col().doc(id));
  }
}

/** registrations/{skrót adresu}: wnioski o konto. TTL Firestore kasuje nierozpatrzone (expireAt). */
class FirestoreRegistrationStore implements RegistrationStore {
  constructor(private db: Firestore) {}
  private col() {
    return this.db.collection("registrations");
  }
  async list() {
    const snap = await this.col().orderBy("createdAt").get();
    return snap.docs.map((d) => revive<RegistrationRecord>(d.data()));
  }
  async get(id: string) {
    const snap = await this.col().doc(id).get();
    return snap.exists ? revive<RegistrationRecord>(snap.data()) : null;
  }
  async create(rec: RegistrationRecord) {
    try {
      await this.col().doc(rec.id).create(rec);
      return true;
    } catch (err) {
      if ((err as { code?: number }).code === ALREADY_EXISTS) return false;
      throw err;
    }
  }
  async delete(id: string) {
    await this.col().doc(id).delete();
  }
}

class FirestoreRegistrationConfigStore implements RegistrationConfigStore {
  constructor(private db: Firestore) {}
  async get() {
    const snap = await this.db.collection("meta").doc("registration").get();
    if (!snap.exists) return null;
    const d = snap.data()!;
    return { open: d.open === true, maxUsers: typeof d.maxUsers === "number" ? d.maxUsers : 0 };
  }
  async put(c: RegistrationConfig) {
    await this.db.collection("meta").doc("registration").set({ open: c.open, maxUsers: c.maxUsers, updatedAt: new Date() });
  }
}

/** usage/{uid}_{dzień}: dzienne liczniki zużycia; TTL Firestore kasuje stare (expireAt). */
class FirestoreUsageStore implements UsageStore {
  constructor(private db: Firestore) {}
  private ref(uid: string, day: string) {
    return this.db.collection("usage").doc(`${uid}_${day}`);
  }
  private static read(d: Record<string, unknown> | undefined): UsageRecord {
    const u = emptyUsage();
    for (const k of Object.keys(u) as UsageKind[]) if (typeof d?.[k] === "number") u[k] = d[k] as number;
    return u;
  }
  async get(uid: string, day: string) {
    const snap = await this.ref(uid, day).get();
    return FirestoreUsageStore.read(snap.data());
  }
  async add(uid: string, day: string, kind: UsageKind, amount: number, expireAt: Date) {
    const ref = this.ref(uid, day);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const u = FirestoreUsageStore.read(snap.data());
      u[kind] += amount;
      tx.set(ref, { ...u, expireAt });
      return u;
    });
  }
}

class FirestoreMeetingIndexStore implements MeetingIndexStore {
  constructor(private db: Firestore) {}
  async get(tokenHash: string) {
    const snap = await this.db.collection("meetingIndex").doc(tokenHash).get();
    return snap.exists ? ((snap.data()?.uid as string | undefined) ?? null) : null;
  }
  async put(tokenHash: string, uid: string, expireAt: Date) {
    await this.db.collection("meetingIndex").doc(tokenHash).set({ uid, expireAt });
  }
}

/** meta/layout: przełącznik układu danych (ustawia go skrypt migracji). */
class FirestoreLayoutStore implements LayoutStore {
  constructor(private db: Firestore) {}
  async get() {
    const snap = await this.db.collection("meta").doc("layout").get();
    const v = snap.exists ? snap.data()?.layout : null;
    return v === "legacy" || v === "users" ? (v as DataLayout) : null;
  }
  async set(layout: DataLayout) {
    await this.db.collection("meta").doc("layout").set({ layout, updatedAt: new Date() });
  }
}

/** Magazyny jednego użytkownika pod wskazanym korzeniem (cała baza albo users/{uid}). */
function userStores(db: Firestore, root: Root, global: GlobalStores, passkeys: PasskeyStore): Stores {
  return {
    sessions: global.sessions,
    limits: global.limits,
    passkeys,
    accounts: new FirestoreAccountStore(db, root),
    settings: new FirestoreSettingsStore(db, root),
    runs: new FirestoreRunStore(db, root),
    briefs: new FirestoreBriefStore(db, root),
    slots: new FirestoreDocs<SlotRecord>(root, "slots") as SlotStore,
    actions: new FirestorePendingActionStore(db, root),
    conversations: new FirestoreConversationStore(db, root),
    push: new FirestoreDocs<PushSubscriptionRecord>(root, "pushSubscriptions") as PushStore,
    notices: new FirestoreNoticeStore(db, root),
    meetings: new FirestoreDocs<MeetingRecord>(root, "meetings") as MeetingStore,
    notes: new FirestoreDocs<NoteRecord>(root, "notes") as NoteStore,
    timings: new FirestoreDocs<TimingRecord>(root, "timings") as TimingStore,
    invites: new FirestoreDocs<InviteRecord>(root, "invites") as InviteStore,
    mailEvents: new FirestoreDocs<MailEventRecord>(root, "mailEvents") as MailEventStore,
  };
}

export function firestoreGlobalStores(db: Firestore): GlobalStores {
  return {
    sessions: new FirestoreSessionStore(db),
    limits: new FirestoreRateLimitStore(db),
    passkeys: new FirestorePasskeyStore(db),
    users: new FirestoreUserStore(db),
    meetingIndex: new FirestoreMeetingIndexStore(db),
    layout: new FirestoreLayoutStore(db),
    registrations: new FirestoreRegistrationStore(db),
    registrationConfig: new FirestoreRegistrationConfigStore(db),
    usage: new FirestoreUsageStore(db),
  };
}

/** Wszystkie kolekcje użytkownika (do migracji i usuwania konta). */
export const USER_COLLECTIONS = [
  "accounts",
  "config",
  "runs",
  "briefs",
  "slots",
  "pendingActions",
  "conversations",
  "pushSubscriptions",
  "notices",
  "meetings",
  "notes",
  "timings",
  "invites",
  "mailEvents",
] as const;

export function firestoreHub(db: Firestore = firestore(), opts: { defaultLayout: DataLayout; layoutCacheMs?: number }): DataHub {
  const global = firestoreGlobalStores(db);
  return layeredHub(global, opts, (uid, layout, user) =>
    layout === "legacy"
      ? userStores(db, db, global, global.passkeys)
      : userStores(db, db.collection("users").doc(uid), global, scopedPasskeys(global.passkeys, uid, user.role === "owner")),
  );
}

/** Tylko testy integracyjne (emulator): stare kolekcje jak przed etapem wielu użytkowników. */
export function firestoreStores(instance: Firestore = firestore()): Stores {
  const global = firestoreGlobalStores(instance);
  return userStores(instance, instance, global, global.passkeys);
}
