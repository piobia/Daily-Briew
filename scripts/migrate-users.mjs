// Etap 2a: przeniesienie danych do układu wielu użytkowników (users/{uid}/…).
// Użycie (w folderze repozytorium, po: gcloud auth application-default login):
//   npm run migrate:users -- --dry-run     tylko policz, niczego nie zmieniaj
//   npm run migrate:users                  kopia zapasowa + migracja + przełączenie aplikacji
//   npm run migrate:users -- --rollback    wycofanie: aplikacja wraca do starych kolekcji
//                                          (zmiany zrobione po migracji są kopiowane z powrotem)
//   npm run migrate:users -- --status      który układ jest teraz włączony
// Opcje: --project ID, --database NAZWA (domyślnie produkcja „(default)”, test: --database test).
// Stare kolekcje zostają nietknięte, więc wycofanie zawsze ma do czego wrócić.
import { existsSync, readFileSync } from "node:fs";
import { Firestore } from "@google-cloud/firestore";
import { arg, ask, gcloud, tfvar } from "./lib.mjs";
import { backfill, copyFromUser, copyToUser, ensureOwnerDoc, getLayout, setLayout, verifyCopy } from "./migrate-users-core.mjs";

const projectId = arg("project") ?? tfvar("project_id");
const databaseId = arg("database") ?? "(default)";
const flag = (n) => process.argv.includes(`--${n}`);
if (!projectId) {
  console.error("Podaj --project albo uruchom polecenie w folderze repozytorium (infra/terraform.tfvars).");
  process.exit(1);
}

function allowedEmails() {
  if (!existsSync("infra/terraform.tfvars")) return [];
  const m = readFileSync("infra/terraform.tfvars", "utf8").match(/^\s*allowed_emails\s*=\s*\[([^\]]*)\]/m);
  return m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
}

const db = new Firestore({ projectId, databaseId });
const label = `${projectId} / baza ${databaseId}`;
const layout = await getLayout(db);

if (flag("status")) {
  console.log(`${label}: układ danych = ${layout ?? "brak przełącznika (ustawienie usługi, produkcja: stare kolekcje)"}`);
  process.exit(0);
}

if (flag("rollback")) {
  console.log(`Wycofanie migracji w ${label}.`);
  if ((await ask('Aplikacja wróci do starych kolekcji. Wpisz "tak": ')) !== "tak") process.exit(0);
  const r = await copyFromUser(db);
  for (const [name, c] of Object.entries(r)) if (c.copied) console.log(`  ${name}: skopiowano z powrotem ${c.copied}`);
  await setLayout(db, "legacy");
  console.log("Gotowe. Aplikacja używa starych kolekcji (w ciągu ok. 30 sekund na wszystkich instancjach).");
  process.exit(0);
}

if (flag("dry-run")) {
  console.log(`Próba (nic się nie zmienia) w ${label}. Obecny układ: ${layout ?? "stare kolekcje"}.`);
  for (const name of (await import("./migrate-users-core.mjs")).USER_COLLECTIONS) {
    const n = (await db.collection(name).count().get()).data().count;
    console.log(`  ${name}: ${n} dokumentów do skopiowania`);
  }
  process.exit(0);
}

if (layout === "users") {
  console.log(`${label}: migracja była już zrobiona (układ „users”). Nic nie robię.`);
  process.exit(0);
}

console.log(`Migracja danych w ${label}.`);
if ((await ask('Najpierw zrobię kopię zapasową, potem przeniosę dane. Wpisz "tak": ')) !== "tak") process.exit(0);

// 1. Kopia zapasowa (eksport). Bez udanej kopii nie ruszamy danych.
const d = new Date();
const pad = (n) => String(n).padStart(2, "0");
const target = `gs://${projectId}-firestore-exports/przed-migracja-${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
console.log(`\n1/5 Kopia zapasowa do ${target} (1–3 minuty)...`);
gcloud(["firestore", "export", target, `--database=${databaseId}`, `--project=${projectId}`]);

// 2. Właściciel i kopia danych.
const t0 = new Date();
console.log("\n2/5 Kopiuję dane do users/owner/...");
await ensureOwnerDoc(db, allowedEmails());
const copied = await copyToUser(db);
for (const [name, c] of Object.entries(copied)) console.log(`  ${name}: ${c.copied}`);

// 3. Sprawdzenie liczby dokumentów.
console.log("\n3/5 Sprawdzam kopię...");
const diffs = await verifyCopy(db);
if (diffs.length) {
  console.error("Kopia niepełna, przerywam (aplikacja dalej używa starych kolekcji):", diffs);
  process.exit(1);
}

// 4. Passkeye, sesje (bez ponownego logowania) i indeks linków do spotkań.
console.log("\n4/5 Przypisuję passkeye i sesje do Twojego konta...");
const b = await backfill(db);
console.log(`  passkeye: ${b.passkeys}, sesje: ${b.sessions}, linki do spotkań: ${b.meetings}`);

// 5. Przełączenie i druga runda: zmiany z ostatnich sekund (instancje widzą przełącznik do 30 s).
console.log("\n5/5 Przełączam aplikację na nowy układ...");
await setLayout(db, "users");
await new Promise((r) => setTimeout(r, 40_000));
const late = await copyToUser(db, undefined, t0);
const lateCount = Object.values(late).reduce((s, c) => s + c.copied, 0);
if (lateCount) {
  await backfill(db);
  console.log(`  dociągnięto zmian z ostatniej chwili: ${lateCount}`);
}
console.log(`\nGotowe. Kopia zapasowa: ${target}`);
console.log("Wycofanie w razie problemu: npm run migrate:users -- --rollback");
