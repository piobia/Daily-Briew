// Rdzeń migracji „dane jednego użytkownika → users/{uid}/…”. Bez wejścia/wyjścia: używają go
// skrypt migrate-users.mjs i testy na emulatorze. Stare kolekcje NIE są usuwane (wycofanie = przełącznik).

/** Kolekcje użytkownika: ta sama lista co USER_COLLECTIONS w lib/store/firestore.ts (sprawdza to test). */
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
];

export const OWNER_ID = "owner";

/** Właściciel aplikacji: tworzy, jeśli go nie ma, i dopisuje brakujące adresy. */
export async function ensureOwnerDoc(db, emails) {
  const ref = db.collection("users").doc(OWNER_ID);
  const snap = await ref.get();
  const lower = emails.map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!snap.exists) {
    await ref.set({ emails: lower, role: "owner", features: { pers: true }, createdAt: new Date() });
    return { created: true };
  }
  const have = snap.get("emails") ?? [];
  const missing = lower.filter((e) => !have.includes(e));
  if (missing.length) await ref.update({ emails: [...have, ...missing] });
  return { created: false };
}

/**
 * Kopiuje dokumenty kolekcji z `from` do `to` (obie to Firestore albo DocumentReference).
 * since: kopiuj tylko dokumenty zmienione po tej chwili (druga, uzupełniająca runda).
 */
async function copyCollection(db, from, to, name, since) {
  const snap = await from.collection(name).get();
  const writer = db.bulkWriter();
  let copied = 0;
  for (const d of snap.docs) {
    if (since && d.updateTime.toDate() <= since) continue;
    writer.set(to.collection(name).doc(d.id), d.data());
    copied++;
  }
  await writer.close();
  return { total: snap.size, copied };
}

async function countDocs(ref, name) {
  const agg = await ref.collection(name).count().get();
  return agg.data().count;
}

/** Kopia legacy → users/owner. Zwraca liczby dla każdej kolekcji. */
export async function copyToUser(db, uid = OWNER_ID, since) {
  const target = db.collection("users").doc(uid);
  const out = {};
  for (const name of USER_COLLECTIONS) out[name] = await copyCollection(db, db, target, name, since);
  return out;
}

/** Kopia users/owner → legacy (wycofanie z przeniesieniem zmian zrobionych po migracji). */
export async function copyFromUser(db, uid = OWNER_ID) {
  const source = db.collection("users").doc(uid);
  const out = {};
  for (const name of USER_COLLECTIONS) out[name] = await copyCollection(db, source, db, name);
  return out;
}

/** Porównanie liczby dokumentów: lista kolekcji, w których kopii jest mniej niż oryginałów. */
export async function verifyCopy(db, uid = OWNER_ID) {
  const target = db.collection("users").doc(uid);
  const diffs = [];
  for (const name of USER_COLLECTIONS) {
    const [src, dst] = await Promise.all([countDocs(db, name), countDocs(target, name)]);
    if (dst < src) diffs.push({ name, src, dst });
  }
  return diffs;
}

/** Passkeye i sesje bez właściciela dostają uid właściciela; prośby o spotkanie trafiają do indeksu. */
export async function backfill(db, uid = OWNER_ID) {
  const writer = db.bulkWriter();
  let passkeys = 0;
  let sessions = 0;
  let meetings = 0;
  for (const d of (await db.collection("passkeys").get()).docs) {
    if (!d.get("uid")) {
      writer.update(d.ref, { uid });
      passkeys++;
    }
  }
  for (const d of (await db.collection("sessions").get()).docs) {
    if (!d.get("uid")) {
      writer.update(d.ref, { uid });
      sessions++;
    }
  }
  for (const d of (await db.collection("users").doc(uid).collection("meetings").get()).docs) {
    writer.set(db.collection("meetingIndex").doc(d.id), { uid, expireAt: d.get("expireAt") ?? new Date(Date.now() + 30 * 86_400_000) });
    meetings++;
  }
  await writer.close();
  return { passkeys, sessions, meetings };
}

export async function getLayout(db) {
  const snap = await db.collection("meta").doc("layout").get();
  return snap.exists ? snap.get("layout") : null;
}

export async function setLayout(db, layout) {
  if (layout !== "legacy" && layout !== "users") throw new Error("bad-layout");
  await db.collection("meta").doc("layout").set({ layout, updatedAt: new Date() });
}
