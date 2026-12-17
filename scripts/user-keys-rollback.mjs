// Etap 2b: wycofanie kluczy użytkowników. Przywraca tokeny sprzed zmiany (pole tokenV0).
// Kolejność (README „Klucze użytkowników”): najpierw wyłącz klucze w usłudze, potem ten skrypt.
// Użycie: npm run user-keys:rollback  [-- --database test] [-- --dry-run]
import { FieldValue, Firestore } from "@google-cloud/firestore";
import { arg, ask, tfvar } from "./lib.mjs";

const projectId = arg("project") ?? tfvar("project_id");
const databaseId = arg("database") ?? "(default)";
const dry = process.argv.includes("--dry-run");
if (!projectId) {
  console.error("Podaj --project albo uruchom polecenie w folderze repozytorium.");
  process.exit(1);
}
const db = new Firestore({ projectId, databaseId });
const users = await db.collection("users").listDocuments();
const todo = [];
let noBackup = 0;
for (const u of users) {
  for (const d of (await u.collection("accounts").get()).docs) {
    const v0 = d.get("tokenV0");
    if (v0) todo.push({ ref: d.ref, v0 });
    else if (d.get("token")?.keyVersion === "uk1") noBackup++;
  }
}
console.log(`${projectId} / ${databaseId}: do przywrócenia ${todo.length} kont.`);
if (noBackup) console.log(`Konta podłączone już z kluczem użytkownika (bez starej postaci): ${noBackup}. Po wycofaniu trzeba je podłączyć ponownie.`);
if (dry || !todo.length) process.exit(0);
if ((await ask('Przywrócić stare tokeny? Wpisz "tak": ')) !== "tak") process.exit(0);
for (const t of todo) await t.ref.update({ token: t.v0, tokenV0: FieldValue.delete() });
console.log("Gotowe.");
