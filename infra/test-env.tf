# Środowisko testowe w tym samym projekcie, na osobnych zasobach:
# osobna usługa Cloud Run (brief-test), osobna baza Firestore (test), osobny bucket na nagrania,
# osobny klucz KMS, osobne konta serwisowe i osobny klient OAuth.
# Konto serwisowe testu nie ma dostępu do bazy, bucketu, klucza ani sekretów produkcji.
# Wszystko powstaje dopiero po wpisaniu test_google_oauth_client_id w terraform.tfvars.

locals {
  test         = var.test_google_oauth_client_id != ""
  test_run_url = "https://brief-test-${data.google_project.this.number}.${var.region}.run.app"
  # Klucze Claude, Speechify i aplikacji Microsoft są wspólne (te same konta i rachunki). Logowanie i powiadomienia mają osobne sekrety.
  test_secrets = ["google-oauth-client-secret-test", "vapid-private-key-test"]
  # Aplikacja Microsoft (etap 4) jest wspólna: ma adresy powrotu produkcji i testu.
  test_shared_secrets = ["anthropic-api-key", "speechify-api-key", "microsoft-oauth-client-secret"]
}

# --- Baza ---
resource "google_firestore_database" "test" {
  count                   = local.test ? 1 : 0
  name                    = "test"
  location_id             = var.region
  type                    = "FIRESTORE_NATIVE"
  delete_protection_state = "DELETE_PROTECTION_DISABLED"
  deletion_policy         = "DELETE"
  depends_on              = [google_project_service.apis]
}

resource "google_firestore_field" "test_ttl" {
  for_each   = local.test ? toset(local.ttl_collections) : toset([])
  database   = google_firestore_database.test[0].name
  collection = each.value
  field      = "expireAt"
  ttl_config {}
}

# --- Nagrania ---
resource "google_storage_bucket" "audio_test" {
  count                       = local.test ? 1 : 0
  name                        = "${var.project_id}-brief-audio-test"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = true

  lifecycle_rule {
    condition { age = 14 }
    action { type = "Delete" }
  }
  # Nagranie znika razem z briefem: aplikacja ustawia customTime = koniec przechowywania briefu.
  lifecycle_rule {
    condition {
      days_since_custom_time              = 0
      send_days_since_custom_time_if_zero = true
    }
    action { type = "Delete" }
  }
  depends_on = [google_project_service.apis]
}

# --- Klucz do tokenów ---
resource "google_kms_crypto_key" "oauth_tokens_test" {
  count           = local.test ? 1 : 0
  name            = "oauth-tokens-test"
  key_ring        = google_kms_key_ring.brief.id
  rotation_period = "7776000s"
  purpose         = "ENCRYPT_DECRYPT"
}

# --- Sekrety ---
resource "google_secret_manager_secret" "test" {
  for_each  = local.test ? toset(local.test_secrets) : toset([])
  secret_id = each.value
  replication {
    user_managed {
      replicas { location = var.region }
    }
  }
  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_version" "test_placeholder" {
  for_each    = google_secret_manager_secret.test
  secret      = each.value.id
  secret_data = "PLACEHOLDER"
  lifecycle {
    ignore_changes = [secret_data, enabled]
  }
}

# --- Konta serwisowe ---
resource "google_service_account" "test_runtime" {
  count        = local.test ? 1 : 0
  account_id   = "brief-test-runtime"
  display_name = "Brief TEST: aplikacja (bez dostępu do produkcji)"
}

resource "google_service_account" "test_deployer" {
  count        = local.test ? 1 : 0
  account_id   = "brief-test-deployer"
  display_name = "Brief TEST: wdrożenia gałęzi z GitHub Actions"
}

# Tylko baza „test”: warunek IAM na nazwie bazy.
resource "google_project_iam_member" "test_runtime_firestore" {
  count   = local.test ? 1 : 0
  project = var.project_id
  role    = "roles/datastore.user"
  member  = google_service_account.test_runtime[0].member
  condition {
    title      = "tylko-bazy-testu"
    expression = "resource.name == \"projects/${var.project_id}/databases/test\" || resource.name == \"projects/${var.project_id}/databases/keys-test\""
  }
}

resource "google_project_iam_member" "test_runtime_speech" {
  count   = local.test ? 1 : 0
  project = var.project_id
  role    = "roles/speech.client"
  member  = google_service_account.test_runtime[0].member
}

resource "google_storage_bucket_iam_member" "test_runtime_audio" {
  count  = local.test ? 1 : 0
  bucket = google_storage_bucket.audio_test[0].name
  role   = "roles/storage.objectAdmin"
  member = google_service_account.test_runtime[0].member
}

resource "google_kms_crypto_key_iam_member" "test_runtime_kms" {
  count         = local.test ? 1 : 0
  crypto_key_id = google_kms_crypto_key.oauth_tokens_test[0].id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = google_service_account.test_runtime[0].member
}

resource "google_secret_manager_secret_iam_member" "test_runtime_own" {
  for_each  = google_secret_manager_secret.test
  secret_id = each.value.id
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.test_runtime[0].member
}

resource "google_secret_manager_secret_iam_member" "test_runtime_shared" {
  for_each  = local.test ? toset(local.test_shared_secrets) : toset([])
  secret_id = google_secret_manager_secret.s[each.value].id
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.test_runtime[0].member
}

# --- Usługa ---
resource "google_cloud_run_v2_service" "brief_test" {
  count               = local.test ? 1 : 0
  name                = "brief-test"
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false

  template {
    service_account                  = google_service_account.test_runtime[0].email
    timeout                          = "300s"
    max_instance_request_concurrency = 20
    scaling {
      min_instance_count = 0
      max_instance_count = 1
    }
    containers {
      image = "us-docker.pkg.dev/cloudrun/container/hello"
      resources {
        limits   = { cpu = "1", memory = "1Gi" }
        cpu_idle = true
      }
      env {
        name  = "APP_ENV"
        value = "test"
      }
      # Test od razu w układzie wielu użytkowników (users/{uid}/…). Produkcja przechodzi na niego skryptem migracji.
      env {
        name  = "DATA_LAYOUT_DEFAULT"
        value = "users"
      }
      env {
        name  = "APP_ORIGIN"
        value = local.test_run_url
      }
      env {
        name  = "ALLOWED_EMAILS"
        value = join(",", var.allowed_emails)
      }
      env {
        name  = "GOOGLE_CLIENT_ID"
        value = var.test_google_oauth_client_id
      }
      env {
        name  = "GCP_PROJECT_ID"
        value = var.project_id
      }
      env {
        name  = "FIRESTORE_DATABASE"
        value = "test"
      }
      env {
        name  = "KMS_KEY_NAME"
        value = google_kms_crypto_key.oauth_tokens_test[0].id
      }
      env {
        name  = "KEYS_DATABASE"
        value = google_firestore_database.keys_test[0].name
      }
      env {
        name  = "USER_KEYS_KMS_KEY"
        value = google_kms_crypto_key.user_keys_test[0].id
      }
      env {
        name  = "AUDIO_BUCKET"
        value = google_storage_bucket.audio_test[0].name
      }
      # Bez TASKS_QUEUE: brief generuje się w samym żądaniu. Bez Schedulera: zegar testu jest zamknięty.
      env {
        name = "GOOGLE_CLIENT_SECRET"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.test["google-oauth-client-secret-test"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "VAPID_KEYS"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.test["vapid-private-key-test"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "ANTHROPIC_API_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.s["anthropic-api-key"].secret_id
            version = "latest"
          }
        }
      }
      env {
        # Etap 4: aplikacja Microsoft Entra (konta Outlook). Bez ID albo z sekretem PLACEHOLDER przycisk Microsoft jest ukryty.
        name  = "MICROSOFT_CLIENT_ID"
        value = var.microsoft_client_id
      }
      env {
        name = "MICROSOFT_CLIENT_SECRET"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.s["microsoft-oauth-client-secret"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "SPEECHIFY_API_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.s["speechify-api-key"].secret_id
            version = "latest"
          }
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [
      template[0].containers[0].image,
      client,
      client_version,
      template[0].labels,
      template[0].annotations,
    ]
  }

  depends_on = [
    google_secret_manager_secret_version.test_placeholder,
    google_secret_manager_secret_iam_member.test_runtime_own,
    google_secret_manager_secret_iam_member.test_runtime_shared,
  ]
}

resource "google_cloud_run_v2_service_iam_member" "test_public" {
  count    = local.test ? 1 : 0
  name     = google_cloud_run_v2_service.brief_test[0].name
  location = var.region
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# --- Wdrożenia gałęzi ---
# Osobna pula tożsamości: token z dowolnej gałęzi nie może pasować do wdrożeń produkcji
# (powiązanie produkcji wskazuje całą pulę „github”, która przyjmuje tylko main).
resource "google_iam_workload_identity_pool" "github_test" {
  count                     = local.test ? 1 : 0
  workload_identity_pool_id = "github-test"
  display_name              = "GitHub Actions (test)"
  depends_on                = [google_project_service.apis]
}

resource "google_iam_workload_identity_pool_provider" "github_test" {
  count                              = local.test ? 1 : 0
  workload_identity_pool_id          = google_iam_workload_identity_pool.github_test[0].workload_identity_pool_id
  workload_identity_pool_provider_id = "github"
  display_name                       = "GitHub OIDC (test)"
  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.repository" = "assertion.repository"
    "attribute.ref"        = "assertion.ref"
  }
  attribute_condition = "assertion.repository == '${var.github_repo}'"
  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account_iam_member" "test_deployer_wif" {
  count              = local.test ? 1 : 0
  service_account_id = google_service_account.test_deployer[0].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github_test[0].name}/attribute.repository/${var.github_repo}"
}

resource "google_service_account_iam_member" "test_deployer_actas" {
  count              = local.test ? 1 : 0
  service_account_id = google_service_account.test_runtime[0].name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.test_deployer[0].member
}

resource "google_cloud_run_v2_service_iam_member" "test_deployer" {
  count    = local.test ? 1 : 0
  name     = google_cloud_run_v2_service.brief_test[0].name
  location = var.region
  role     = "roles/run.developer"
  member   = google_service_account.test_deployer[0].member
}

resource "google_artifact_registry_repository_iam_member" "test_deployer_push" {
  count      = local.test ? 1 : 0
  repository = google_artifact_registry_repository.images.name
  location   = var.region
  role       = "roles/artifactregistry.writer"
  member     = google_service_account.test_deployer[0].member
}

resource "google_project_iam_member" "test_deployer_usage" {
  count   = local.test ? 1 : 0
  project = var.project_id
  role    = "roles/serviceusage.serviceUsageConsumer"
  member  = google_service_account.test_deployer[0].member
}

output "test_env" {
  description = "Środowisko testowe: adres i zmienne do GitHuba (puste, dopóki nie ma test_google_oauth_client_id)."
  value = local.test ? {
    url                   = local.test_run_url
    oauth_redirect_uri    = "${local.test_run_url}/api/auth/callback"
    GCP_TEST_WIF_PROVIDER = google_iam_workload_identity_pool_provider.github_test[0].name
    GCP_TEST_DEPLOYER_SA  = google_service_account.test_deployer[0].email
  } : null
}
