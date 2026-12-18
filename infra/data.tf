# --- Firestore ---
resource "google_firestore_database" "default" {
  name                    = "(default)"
  location_id             = var.region
  type                    = "FIRESTORE_NATIVE"
  delete_protection_state = "DELETE_PROTECTION_ENABLED"
  deletion_policy         = "ABANDON"
  # Odtworzenie bazy z dowolnej minuty ostatnich 7 dni (kopie zapasowe: backups.tf).
  point_in_time_recovery_enablement = "POINT_IN_TIME_RECOVERY_ENABLED"
  depends_on                        = [google_project_service.apis]
}

# Polityki TTL: Firestore sam kasuje dokumenty po dacie w polu expireAt.
locals {
  ttl_collections = ["sessions", "runs", "briefs", "pendingActions", "conversations", "rateLimits", "notices", "meetings", "meetingIndex", "registrations", "usage"]
}

resource "google_firestore_field" "ttl" {
  for_each   = toset(local.ttl_collections)
  database   = google_firestore_database.default.name
  collection = each.value
  field      = "expireAt"
  ttl_config {}
}

# --- Cloud Storage: audio ---
resource "google_storage_bucket" "audio" {
  name                        = "${var.project_id}-brief-audio"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  lifecycle_rule {
    condition { age = 30 }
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

resource "google_storage_bucket_iam_member" "runtime_audio" {
  bucket = google_storage_bucket.audio.name
  role   = "roles/storage.objectAdmin"
  member = google_service_account.runtime.member
}

# --- Cloud KMS: szyfrowanie refresh tokenów (envelope encryption) ---
# Uwaga: pęku kluczy KMS nie da się usunąć z projektu, to normalne.
resource "google_kms_key_ring" "brief" {
  name       = "brief"
  location   = var.region
  depends_on = [google_project_service.apis]
}

resource "google_kms_crypto_key" "oauth_tokens" {
  name            = "oauth-tokens"
  key_ring        = google_kms_key_ring.brief.id
  rotation_period = "7776000s" # 90 dni
  purpose         = "ENCRYPT_DECRYPT"
  lifecycle {
    prevent_destroy = true
  }
}

resource "google_kms_crypto_key_iam_member" "runtime_kms" {
  crypto_key_id = google_kms_crypto_key.oauth_tokens.id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = google_service_account.runtime.member
}

# --- Secret Manager ---
# Terraform tworzy sekrety z wartością zastępczą. Prawdziwe wartości dodajesz
# poleceniem `npm run secrets:set`, więc nigdy nie trafiają do stanu Terraformu.
locals {
  # microsoft-oauth-client-secret: etap 4 (Outlook). PLACEHOLDER = podłączanie kont Microsoft wyłączone.
  # turnstile-secret-key: formularz rejestracji (Cloudflare Turnstile). PLACEHOLDER = wnioski nieprzyjmowane.
  secrets = ["google-oauth-client-secret", "anthropic-api-key", "speechify-api-key", "vapid-private-key", "microsoft-oauth-client-secret", "turnstile-secret-key"]
}

resource "google_secret_manager_secret" "s" {
  for_each  = toset(local.secrets)
  secret_id = each.value
  replication {
    user_managed {
      replicas { location = var.region }
    }
  }
  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_version" "placeholder" {
  for_each    = google_secret_manager_secret.s
  secret      = each.value.id
  secret_data = "PLACEHOLDER"
  lifecycle {
    ignore_changes = [secret_data, enabled]
  }
}

resource "google_secret_manager_secret_iam_member" "runtime_secrets" {
  for_each  = google_secret_manager_secret.s
  secret_id = each.value.id
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.runtime.member
}

# --- Artifact Registry ---
resource "google_artifact_registry_repository" "images" {
  repository_id = "brief"
  location      = var.region
  format        = "DOCKER"
  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"
    most_recent_versions { keep_count = 10 }
  }
  depends_on = [google_project_service.apis]
}

resource "google_artifact_registry_repository_iam_member" "deployer_push" {
  repository = google_artifact_registry_repository.images.name
  location   = var.region
  role       = "roles/artifactregistry.writer"
  member     = google_service_account.deployer.member
}
