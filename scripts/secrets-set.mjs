// Wpisuje wartości sekretów do Secret Managera (wartość podajesz z klawiatury, nie pojawia się na ekranie).
// Użycie: npm run secrets:set [-- google-oauth-client-secret anthropic-api-key ...]
// Środowisko testowe: npm run secrets:set -- --test google-oauth-client-secret (zapisuje sekret z końcówką -test)
import { arg, ask, gcloud, tfvar } from "./lib.mjs";

const ALL = {
  "google-oauth-client-secret": "Client secret klienta OAuth (konsola Google Cloud → Google Auth Platform → Clients)",
  "anthropic-api-key": "Klucz Anthropic API (console.anthropic.com)",
  "speechify-api-key": "Klucz Speechify API (panel Speechify → API keys)",
  "vapid-private-key": "Klucze VAPID jako JSON (lepiej użyj npm run vapid:init, który je wygeneruje)",
  "microsoft-oauth-client-secret": "Wartość (Value) sekretu klienta aplikacji Microsoft Entra (Certificates & secrets → Client secrets)",
  "turnstile-secret-key": "Klucz tajny Cloudflare Turnstile (panel Cloudflare → Turnstile → Twój widżet → Secret Key)",
};

const project = arg("project") ?? tfvar("project_id");
if (!project) {
  console.error("Nie znam projektu. Podaj --project albo uruchom najpierw npm run bootstrap.");
  process.exit(1);
}
const test = process.argv.includes("--test");
// W teście osobne są tylko sekret klienta OAuth i klucze VAPID; klucze Claude i Speechify są wspólne.
const TEST_OWN = new Set(["google-oauth-client-secret", "vapid-private-key"]);
const names = process.argv.slice(2).filter((a) => !a.startsWith("--") && a !== project);
const selected = names.length ? names : test ? [...TEST_OWN] : Object.keys(ALL).filter((n) => n !== "turnstile-secret-key");
const service = test ? "brief-test" : "brief";
// Sekret Microsoft jest wspólny dla produkcji i testu: po zmianie przeładowujemy obie usługi.
const services = selected.includes("microsoft-oauth-client-secret") ? ["brief", "brief-test"] : [service];

let changed = 0;
for (const name of selected) {
  if (!ALL[name]) {
    console.error(`Nieznany sekret: ${name}`);
    continue;
  }
  let value = await ask(`${ALL[name]}\n  ${name} (Enter = pomiń): `, { hidden: true });
  if (!value) continue;
  if (name === "google-oauth-client-secret" && value.startsWith("{")) {
    // Wklejony cały plik JSON klienta OAuth: bierzemy z niego samo pole client_secret.
    try {
      const j = JSON.parse(value);
      value = (j.web ?? j.installed ?? j).client_secret ?? "";
    } catch {
      value = "";
    }
    if (!value) {
      console.error("  To nie wygląda na client secret. Wklej samą wartość (zaczyna się od GOCSPX-).");
      continue;
    }
    console.log("  Wykryto plik JSON klienta: zapisuję samo pole client_secret.");
  }
  const secretId = test && TEST_OWN.has(name) ? `${name}-test` : name;
  gcloud(["secrets", "versions", "add", secretId, "--data-file=-", `--project=${project}`], { input: value, quiet: true });
  console.log(`  zapisano nową wersję ${secretId}`);
  changed++;
}

if (changed) {
  // Nowa rewizja Cloud Run czyta najnowsze wersje sekretów.
  for (const svc of services) {
    const res = gcloud(
      ["run", "services", "update", svc, "--region=europe-central2", `--project=${project}`, `--update-labels=secrets-updated=${Date.now()}`],
      { allowFail: true, quiet: true },
    );
    console.log(res.ok ? `Cloud Run (${svc}) przeładowany z nowymi sekretami.` : `Cloud Run (${svc}) jeszcze nie istnieje albo brak uprawnień: sekrety zadziałają przy następnym wdrożeniu.`);
  }
}
