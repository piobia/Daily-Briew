// Awaryjne usunięcie wszystkich passkeyów (np. po utracie telefonu).
// Po resecie przy następnym logowaniu Google utworzysz nowy passkey.
// Użycie: npm run passkeys:reset   (wymaga: gcloud auth application-default login)
import { Firestore } from "@google-cloud/firestore";
import { arg, ask, tfvar } from "./lib.mjs";

const projectId = arg("project") ?? tfvar("project_id");
if (!projectId) {
  console.error("Podaj --project albo uzupełnij infra/terraform.tfvars.");
  process.exit(1);
}
const answer = await ask(`Usunąć WSZYSTKIE passkeye w projekcie ${projectId}? Wpisz "tak": `);
if (answer !== "tak") process.exit(0);
const db = new Firestore({ projectId });
const snap = await db.collection("passkeys").get();
for (const d of snap.docs) await d.ref.delete();
const sessions = await db.collection("sessions").get();
for (const d of sessions.docs) await d.ref.delete();
console.log(`Usunięto ${snap.size} passkeyów i wylogowano wszystkie sesje.`);
