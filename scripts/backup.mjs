// Kopia zapasowa bazy produkcyjnej przed migracją danych (eksport do Cloud Storage).
// Użycie:
//   npm run backup                 eksport całej bazy do gs://PROJEKT-firestore-exports/RRRR-MM-DD-GGMM
//   npm run backup -- --list       lista codziennych kopii (z harmonogramu Terraform) i eksportów
// Odtworzenie zawsze do NOWEJ bazy, nigdy na produkcję (instrukcja w README: „Kopie zapasowe i odtworzenie”).
import { arg, gcloud, tfvar } from "./lib.mjs";

const project = arg("project") ?? tfvar("project_id");
const region = tfvar("region") ?? "europe-central2";
if (!project) {
  console.error("Nie znam projektu. Podaj --project albo uruchom polecenie w folderze repozytorium.");
  process.exit(1);
}
const bucket = `gs://${project}-firestore-exports`;

if (process.argv.includes("--list")) {
  console.log("Codzienne kopie (trzymane 14 dni):");
  gcloud(["firestore", "backups", "list", `--location=${region}`, `--project=${project}`, "--format=table(name.basename(),database.basename(),snapshotTime,state)"]);
  console.log(`\nEksporty przed migracjami (${bucket}):`);
  gcloud(["storage", "ls", `${bucket}/`, `--project=${project}`], { allowFail: true });
  process.exit(0);
}

const d = new Date();
const pad = (n) => String(n).padStart(2, "0");
const name = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
const target = `${bucket}/${name}`;
console.log(`Eksport bazy produkcyjnej do ${target} (zwykle 1–3 minuty)...`);
gcloud(["firestore", "export", target, "--database=(default)", `--project=${project}`]);
console.log(`\nGotowe. Kopia: ${target}`);
console.log("Zapisz tę ścieżkę: przyda się, gdyby trzeba było wycofać migrację.");
