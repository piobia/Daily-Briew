# Trzy konta serwisowe z minimalnymi uprawnieniami (szczegóły w README).

resource "google_service_account" "runtime" {
  account_id   = "brief-runtime"
  display_name = "Brief: aplikacja na Cloud Run"
}

resource "google_service_account" "invoker" {
  account_id   = "brief-invoker"
  display_name = "Brief: tożsamość Schedulera i Cloud Tasks (bez ról)"
}

resource "google_service_account" "deployer" {
  account_id   = "brief-deployer"
  display_name = "Brief: wdrożenia z GitHub Actions"
}

# --- runtime ---
resource "google_project_iam_member" "runtime_firestore" {
  project = var.project_id
  role    = "roles/datastore.user"
  member  = google_service_account.runtime.member
}

resource "google_project_iam_member" "runtime_speech" {
  project = var.project_id
  role    = "roles/speech.client"
  member  = google_service_account.runtime.member
}

# Runtime dołącza token OIDC konta invoker do zadań Cloud Tasks.
resource "google_service_account_iam_member" "runtime_actas_invoker" {
  service_account_id = google_service_account.invoker.name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.runtime.member
}

# --- deployer ---
resource "google_service_account_iam_member" "deployer_actas_runtime" {
  service_account_id = google_service_account.runtime.name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.deployer.member
}

resource "google_project_iam_member" "deployer_roles" {
  for_each = toset([
    "roles/firebasehosting.admin",
    "roles/run.viewer",
    "roles/serviceusage.serviceUsageConsumer",
  ])
  project = var.project_id
  role    = each.value
  member  = google_service_account.deployer.member
}
