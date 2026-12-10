// Generuje klucze VAPID (Web Push) i zapisuje je w sekrecie vapid-private-key. Nic nie wyświetla na ekranie.
// Użycie: npm run vapid:init [-- --force] [-- --test]  (--test: klucze środowiska testowego)
// Uwaga: nowe klucze unieważniają powiadomienia na już zapisanych urządzeniach (trzeba je włączyć ponownie).
import webpush from "web-push";
import { arg, gcloud, tfvar } from "./lib.mjs";

const project = arg("project") ?? tfvar("project_id");
if (!project) {
  console.error("Nie znam projektu. Podaj --project albo uruchom najpierw npm run bootstrap.");
  process.exit(1);
}

const force = process.argv.includes("--force");
const test = process.argv.includes("--test");
const secret = test ? "vapid-private-key-test" : "vapid-private-key";
const service = test ? "brief-test" : "brief";
const current = gcloud(["secrets", "versions", "access", "latest", `--secret=${secret}`, `--project=${project}`], { allowFail: true, quiet: true });
if (current.ok && current.stdout && current.stdout.trim() !== "PLACEHOLDER" && !force) {
  console.log("Klucze VAPID już są zapisane. Nic nie zmieniam. (Żeby wygenerować nowe, dodaj: -- --force)");
  process.exit(0);
}

const keys = webpush.generateVAPIDKeys();
gcloud(["secrets", "versions", "add", secret, "--data-file=-", `--project=${project}`], { input: JSON.stringify(keys), quiet: true });
console.log("Zapisano klucze VAPID w Secret Managerze.");

const res = gcloud(
  ["run", "services", "update", service, "--region=europe-central2", `--project=${project}`, `--update-labels=secrets-updated=${Date.now()}`],
  { allowFail: true, quiet: true },
);
console.log(res.ok ? "Cloud Run przeładowany z nowymi kluczami." : "Nie udało się przeładować Cloud Run: klucze zadziałają przy następnym wdrożeniu.");
