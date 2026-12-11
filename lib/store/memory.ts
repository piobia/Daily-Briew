import type { BriefRecord } from "../brief/types";
import {
  DEFAULT_SETTINGS,
  type AccountRecord,
  type AccountStore,
  type PasskeyRecord,
  type BriefStore,
  type PasskeyStore,
  type PushStore,
  type RateLimitStore,
  type MeetingRecord,
  type MeetingStore,
  type NoteRecord,
  type NoteStore,
  type TimingRecord,
  type TimingStore,
  type NoticeStore,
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

/** Magazyn w pamięci: testy i szybki podgląd UI bez emulatora. */
export class MemorySessionStore implements SessionStore {
  readonly data = new Map<string, SessionRecord>();
  async get(hash: string) {
    const r = this.data.get(hash);
    return r ? structuredClone(r) : null;
  }
  async create(hash: string, rec: SessionRecord) {
    if (this.data.has(hash)) throw new Error("exists");
    this.data.set(hash, structuredClone(rec));
  }
  async update(hash: string, patch: Partial<SessionRecord>) {
    const r = this.data.get(hash);
    if (!r) throw new Error("not-found");
    this.data.set(hash, { ...r, ...structuredClone(patch) });
  }
  async delete(hash: string) {
    this.data.delete(hash);
  }
}

export class MemoryPasskeyStore implements PasskeyStore {
  readonly data = new Map<string, PasskeyRecord>();
  async list() {
    return [...this.data.values()].map((r) => structuredClone(r));
  }
  async get(id: string) {
    const r = this.data.get(id);
    return r ? structuredClone(r) : null;
  }
  async add(rec: PasskeyRecord) {
    this.data.set(rec.id, structuredClone(rec));
  }
  async updateCounter(id: string, counter: number) {
    const r = this.data.get(id);
    if (r) r.counter = counter;
  }
}

export class MemoryAccountStore implements AccountStore {
  readonly data = new Map<string, AccountRecord>();
  async list() {
    return [...this.data.values()].map((r) => structuredClone(r)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }
  async get(id: string) {
    const r = this.data.get(id);
    return r ? structuredClone(r) : null;
  }
  async put(rec: AccountRecord) {
    this.data.set(rec.id, structuredClone(rec));
  }
  async update(id: string, patch: Partial<AccountRecord>) {
    const r = this.data.get(id);
    if (!r) throw new Error("not-found");
    this.data.set(id, { ...r, ...structuredClone(patch) });
  }
  async delete(id: string) {
    this.data.delete(id);
  }
}

export class MemorySettingsStore implements SettingsStore {
  value: Settings = structuredClone(DEFAULT_SETTINGS);
  async get() {
    return structuredClone(this.value);
  }
  async put(s: Settings) {
    this.value = structuredClone(s);
  }
}

export class MemoryRunStore implements RunStore {
  async clear() {
    const n = this.data.size;
    this.data.clear();
    return n;
  }
  readonly data = new Map<string, RunRecord>();
  async create(rec: RunRecord) {
    if (this.data.has(rec.id)) return false;
    this.data.set(rec.id, structuredClone(rec));
    return true;
  }
  async get(id: string) {
    const r = this.data.get(id);
    return r ? structuredClone(r) : null;
  }
  async claim(id: string, now: Date, leaseMs: number) {
    const r = this.data.get(id);
    if (!r || r.status === "done" || r.status === "failed") return null;
    if (r.status === "generating" && r.leaseUntil && r.leaseUntil > now) return null;
    const next: RunRecord = { ...r, status: "generating", attempts: r.attempts + 1, leaseUntil: new Date(now.getTime() + leaseMs), updatedAt: now };
    this.data.set(id, next);
    return structuredClone(next);
  }
  async update(id: string, patch: Partial<RunRecord>) {
    const r = this.data.get(id);
    if (!r) throw new Error("not-found");
    this.data.set(id, { ...r, ...structuredClone(patch) });
  }
}

export class MemoryBriefStore implements BriefStore {
  async clear() {
    const n = this.data.size;
    this.data.clear();
    return n;
  }
  readonly data = new Map<string, BriefRecord>();
  async create(rec: BriefRecord) {
    if (this.data.has(rec.id)) throw new Error("exists");
    this.data.set(rec.id, structuredClone(rec));
  }
  async get(id: string) {
    const r = this.data.get(id);
    return r ? structuredClone(r) : null;
  }
  async list(p: { limit: number; before?: Date; now: Date }) {
    return [...this.data.values()]
      .filter((r) => r.expireAt > p.now && (!p.before || r.createdAt < p.before))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, p.limit)
      .map((r) => structuredClone(r));
  }
  async update(id: string, patch: Partial<BriefRecord>) {
    const r = this.data.get(id);
    if (!r) throw new Error("not-found");
    this.data.set(id, { ...r, ...structuredClone(patch) });
  }
}

/** Prosty magazyn dokumentów z id (sloty, subskrypcje push). */
class MemoryDocs<T extends { id: string; createdAt: Date }> {
  readonly data = new Map<string, T>();
  async list() {
    return [...this.data.values()].map((r) => structuredClone(r)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }
  async get(id: string) {
    const r = this.data.get(id);
    return r ? structuredClone(r) : null;
  }
  async put(rec: T) {
    this.data.set(rec.id, structuredClone(rec));
  }
  async update(id: string, patch: Partial<T>) {
    const r = this.data.get(id);
    if (r) this.data.set(id, { ...r, ...structuredClone(patch) });
  }
  async delete(id: string) {
    this.data.delete(id);
  }
}
export class MemorySlotStore extends MemoryDocs<SlotRecord> implements SlotStore {}
export class MemoryPushStore extends MemoryDocs<PushSubscriptionRecord> implements PushStore {}
export class MemoryMeetingStore extends MemoryDocs<MeetingRecord> implements MeetingStore {}
export class MemoryNoteStore extends MemoryDocs<NoteRecord> implements NoteStore {}
export class MemoryTimingStore extends MemoryDocs<TimingRecord> implements TimingStore {}

type Check = (r: PendingActionRecord) => Partial<PendingActionRecord> | { refuse: string };

export class MemoryPendingActionStore implements PendingActionStore {
  async clear() {
    const n = this.data.size;
    this.data.clear();
    return n;
  }
  readonly data = new Map<string, PendingActionRecord>();
  async create(rec: PendingActionRecord) {
    if (this.data.has(rec.id)) throw new Error("exists");
    this.data.set(rec.id, structuredClone(rec));
  }
  async get(id: string) {
    const r = this.data.get(id);
    return r ? structuredClone(r) : null;
  }
  async transition(id: string, check: Check) {
    // JS jest jednowątkowy, a ta funkcja nie czeka między odczytem a zapisem: to odpowiednik transakcji.
    const r = this.data.get(id);
    if (!r) return { ok: false as const, reason: "not-found" };
    const res = check(structuredClone(r));
    if ("refuse" in res) return { ok: false as const, reason: String(res.refuse) };
    const next = { ...r, ...structuredClone(res) };
    this.data.set(id, next);
    return { ok: true as const, record: structuredClone(next) };
  }
  async update(id: string, patch: Partial<PendingActionRecord>) {
    const r = this.data.get(id);
    if (r) this.data.set(id, { ...r, ...structuredClone(patch) });
  }
}

export class MemoryConversationStore implements ConversationStore {
  async clear() {
    const n = this.data.size;
    this.data.clear();
    return n;
  }
  readonly data = new Map<string, ConversationRecord>();
  async get(id: string) {
    const r = this.data.get(id);
    return r ? structuredClone(r) : null;
  }
  async put(rec: ConversationRecord) {
    this.data.set(rec.id, structuredClone(rec));
  }
}

export class MemoryRateLimitStore implements RateLimitStore {
  readonly data = new Map<string, number>();
  async hit(key: string, windowMs: number, now: Date) {
    const k = `${key}:${Math.floor(now.getTime() / windowMs)}`;
    const n = (this.data.get(k) ?? 0) + 1;
    this.data.set(k, n);
    return n;
  }
}

export class MemoryNoticeStore implements NoticeStore {
  readonly data = new Map<string, Date>();
  async claim(id: string, expireAt: Date) {
    if (this.data.has(id)) return false;
    this.data.set(id, expireAt);
    return true;
  }
}

export function memoryStores(): Stores {
  return {
    sessions: new MemorySessionStore(),
    passkeys: new MemoryPasskeyStore(),
    accounts: new MemoryAccountStore(),
    settings: new MemorySettingsStore(),
    runs: new MemoryRunStore(),
    briefs: new MemoryBriefStore(),
    slots: new MemorySlotStore(),
    actions: new MemoryPendingActionStore(),
    conversations: new MemoryConversationStore(),
    push: new MemoryPushStore(),
    limits: new MemoryRateLimitStore(),
    notices: new MemoryNoticeStore(),
    meetings: new MemoryMeetingStore(),
    notes: new MemoryNoteStore(),
    timings: new MemoryTimingStore(),
  };
}
