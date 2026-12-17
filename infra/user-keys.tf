# Etap 2b: klucz szyfrowania każdego użytkownika.
# Klucze użytkowników leżą w osobnej bazie Firestore „keys”, opakowane osobnym kluczem KMS „user-keys”.
# Klucz użytkownika opakowuje klucze danych jego refresh tokenów (lib/crypto/user-keys.ts).
# Utrata bazy „keys” = trzeba ponownie podłączyć skrzynki, dlatego ochrona przed usunięciem, PITR i codzienna kopia.

resource "google_firestore_database" "keys" {
  name                              = "keys"
  location_id                       = var.region
  type                              = "FIRESTORE_NATIVE"
  delete_protection_state           = "DELETE_PROTECTION_ENABLED"
  deletion_policy                   = "ABANDON"
  point_in_time_recovery_enablement = "POINT_IN_TIME_RECOVERY_ENABLED"
  depends_on                        = [google_project_service.apis]
}

resource "google_firestore_backup_schedule" "keys_daily" {
  database  = google_firestore_database.keys.name
  retention = "1209600s" # 14 dni
  daily_recurrence {}
}

resource "google_kms_crypto_key" "user_keys" {
  name            = "user-keys"
  key_ring        = google_kms_key_ring.brief.id
  rotation_period = "7776000s" # 90 dni
  purpose         = "ENCRYPT_DECRYPT"
  lifecycle {
    prevent_destroy = true
  }
}

resource "google_kms_crypto_key_iam_member" "runtime_user_keys" {
  crypto_key_id = google_kms_crypto_key.user_keys.id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = google_service_account.runtime.member
}

# --- Test: osobna baza i osobny klucz ---
resource "google_firestore_database" "keys_test" {
  count                   = local.test ? 1 : 0
  name                    = "keys-test"
  location_id             = var.region
  type                    = "FIRESTORE_NATIVE"
  delete_protection_state = "DELETE_PROTECTION_DISABLED"
  deletion_policy         = "DELETE"
  depends_on              = [google_project_service.apis]
}

resource "google_kms_crypto_key" "user_keys_test" {
  count           = local.test ? 1 : 0
  name            = "user-keys-test"
  key_ring        = google_kms_key_ring.brief.id
  rotation_period = "7776000s"
  purpose         = "ENCRYPT_DECRYPT"
}

resource "google_kms_crypto_key_iam_member" "test_runtime_user_keys" {
  count         = local.test ? 1 : 0
  crypto_key_id = google_kms_crypto_key.user_keys_test[0].id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = google_service_account.test_runtime[0].member
}
