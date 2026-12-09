// Jednorazowe przygotowanie projektu GCP przed Terraformem.
// Użycie: npm run bootstrap -- --project daily-briew-123456 [--billing 000000-000000-000000]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { arg, ask, gcloud } from "./lib.mjs";

const REGION = "europe-central2";
const project = arg("project") ?? (await ask("Identyfikator nowego projektu GCP (np. daily-briew-123456): "));
if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) {
  console.error("Nieprawidłowy identyfikator projektu: 6–30 znaków, małe litery, cyfry i myślniki.");
  process.exit(1);
}

console.log("\n1/5 Projekt");
if (gcloud(["projects", "describe", project], { allowFail: true, quiet: true }).ok) {
  console.log(`Projekt ${project} już istnieje, pomijam tworzenie.`);
} else {
  gcloud(["projects", "create", project, "--name=Daily Briew"]);
}

console.log("\n2/5 Rozliczenia (billing)");
let billing = arg("billing");
if (!billing) {
  gcloud(["billing", "accounts", "list"]);
  billing = await ask("Identyfikator konta rozliczeniowego z listy powyżej (ACCOUNT_ID): ");
}
gcloud(["billing", "projects", "link", project, `--billing-account=${billing}`]);

console.log("\n3/5 Podstawowe API");
gcloud(["services", "enable", "cloudresourcemanager.googleapis.com", "serviceusage.googleapis.com", "storage.googleapis.com", "iam.googleapis.com", `--project=${project}`]);

console.log("\n4/5 Bucket na stan Terraformu");
const bucket = `${project}-tfstate`;
if (!gcloud(["storage", "buckets", "describe", `gs://${bucket}`], { allowFail: true, quiet: true }).ok) {
  gcloud(["storage", "buckets", "create", `gs://${bucket}`, `--project=${project}`, `--location=${REGION}`, "--uniform-bucket-level-access", "--public-access-prevention"]);
  gcloud(["storage", "buckets", "update", `gs://${bucket}`, "--versioning"]);
}

console.log("\n5/5 Pliki konfiguracyjne Terraformu");
writeFileSync("infra/backend.hcl", `bucket = "${bucket}"\nprefix = "brief"\n`);
if (!existsSync("infra/terraform.tfvars")) {
  const example = readFileSync("infra/terraform.tfvars.example", "utf8").replace(/project_id\s*=\s*"[^"]*"/, `project_id             = "${project}"`);
  writeFileSync("infra/terraform.tfvars", example);
  console.log("Utworzono infra/terraform.tfvars: uzupełnij google_oauth_client_id (README, krok 4).");
}

if (!gcloud(["auth", "application-default", "print-access-token"], { allowFail: true, quiet: true }).ok) {
  console.log("\nTerraform potrzebuje danych logowania aplikacji. Uruchom: gcloud auth application-default login");
}
gcloud(["auth", "application-default", "set-quota-project", project], { allowFail: true, quiet: true });
console.log(`\nGotowe. Dalej: README, krok 4 (klient OAuth), potem w katalogu infra: terraform init "-backend-config=backend.hcl"`);
