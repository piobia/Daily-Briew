// Wpisuje wartości sekretów do Secret Managera (wartość podajesz z klawiatury, nie pojawia się na ekranie).
// Użycie: npm run secrets:set [-- google-oauth-client-secret anthropic-api-key ...]
import { arg, ask, gcloud, tfvar } from "./lib.mjs";

const ALL = {
  "google-oauth-client-secret": "Client secret klienta OAuth (konsola Google Cloud → Google Auth Platform → Clients)",
  "anthropic-api-key": "Klucz Anthropic API (console.anthropic.com)",
  "speechify-api-key": "Klucz Speechify API",
  "vapid-private-key": "Prywatny klucz VAPID (etap 4, wygeneruje go skrypt)",
};

const project = arg("project") ?? tfvar("project_id");
if (!project) {
  console.error("Nie znam projektu. Podaj --project albo uruchom najpierw npm run bootstrap.");
  process.exit(1);
}
const names = process.argv.slice(2).filter((a) => !a.startsWith("--") && a !== project);
const selected = names.length ? names : Object.keys(ALL);

let changed = 0;
for (const name of selected) {
  if (!ALL[name]) {
    console.error(`Nieznany sekret: ${name}`);
    continue;
  }
  const value = await ask(`${ALL[name]}\n  ${name} (Enter = pomiń): `, { hidden: true });
  if (!value) continue;
  gcloud(["secrets", "versions", "add", name, "--data-file=-", `--project=${project}`], { input: value, quiet: true });
  console.log(`  zapisano nową wersję ${name}`);
  changed++;
}

if (changed) {
  // Nowa rewizja Cloud Run czyta najnowsze wersje sekretów.
  const res = gcloud(
    ["run", "services", "update", "brief", "--region=europe-central2", `--project=${project}`, `--update-labels=secrets-updated=${Date.now()}`],
    { allowFail: true, quiet: true },
  );
  console.log(res.ok ? "Cloud Run przeładowany z nowymi sekretami." : "Cloud Run jeszcze nie istnieje albo brak uprawnień: sekrety zadziałają przy następnym wdrożeniu.");
}
