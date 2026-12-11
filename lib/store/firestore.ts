import { Firestore, Timestamp } from "@google-cloud/firestore";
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
} from "./types";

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
async function clearCollection(db: Firestore, name: string): Promise<number> {
  let total = 0;
  for (;;) {
    const snap = await db.collection(name).limit(400).get();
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

class FirestorePasskeyStore implements PasskeyStore {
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
}

class FirestoreAccountStore implements AccountStore {
  constructor(private db: Firestore) {}
  private col() {
    return this.db.collection("accounts");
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
  constructor(private db: Firestore) {}
  private ref() {
    return this.db.collection("config").doc("settings");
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
    return clearCollection(this.db, "runs");
  }
  constructor(private db: Firestore) {}
  private ref(id: string) {
    return this.db.collection("runs").doc(id);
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
    return clearCollection(this.db, "briefs");
  }
  constructor(private db: Firestore) {}
  private col() {
    return this.db.collection("briefs");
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
    private db: Firestore,
    private name: string,
  ) {}
  protected col() {
    return this.db.collection(this.name);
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
    return clearCollection(this.db, "pendingActions");
  }
  constructor(private db: Firestore) {}
  private ref(id: string) {
    return this.db.collection("pendingActions").doc(id);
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
    return clearCollection(this.db, "conversations");
  }
  constructor(private db: Firestore) {}
  private ref(id: string) {
    return this.db.collection("conversations").doc(id);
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
  constructor(private db: Firestore) {}
  async claim(id: string, expireAt: Date) {
    try {
      await this.db.collection("notices").doc(id).create({ expireAt });
      return true;
    } catch (err) {
      if ((err as { code?: number }).code === ALREADY_EXISTS) return false;
      throw err;
    }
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

export function firestoreStores(instance: Firestore = firestore()): Stores {
  return {
    sessions: new FirestoreSessionStore(instance),
    passkeys: new FirestorePasskeyStore(instance),
    accounts: new FirestoreAccountStore(instance),
    settings: new FirestoreSettingsStore(instance),
    runs: new FirestoreRunStore(instance),
    briefs: new FirestoreBriefStore(instance),
    slots: new FirestoreDocs<SlotRecord>(instance, "slots") as SlotStore,
    actions: new FirestorePendingActionStore(instance),
    conversations: new FirestoreConversationStore(instance),
    push: new FirestoreDocs<PushSubscriptionRecord>(instance, "pushSubscriptions") as PushStore,
    limits: new FirestoreRateLimitStore(instance),
    notices: new FirestoreNoticeStore(instance),
    meetings: new FirestoreDocs<MeetingRecord>(instance, "meetings") as MeetingStore,
    notes: new FirestoreDocs<NoteRecord>(instance, "notes") as NoteStore,
    timings: new FirestoreDocs<TimingRecord>(instance, "timings") as TimingStore,
  };
}
