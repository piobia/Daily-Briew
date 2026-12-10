# Kopie zapasowe bazy produkcyjnej (etap 0 planu wielu użytkowników).
# 1) Odzyskiwanie do punktu w czasie (PITR, 7 dni) włączone w data.tf.
# 2) Codzienna kopia całej bazy, trzymana 14 dni (odtworzenie do NOWEJ bazy, produkcja zostaje nietknięta).
# 3) Bucket na ręczne eksporty przed każdą migracją danych (npm run backup).

resource "google_firestore_backup_schedule" "daily" {
  database  = google_firestore_database.default.name
  retention = "1209600s" # 14 dni
  daily_recurrence {}
}

resource "google_storage_bucket" "exports" {
  name                        = "${var.project_id}-firestore-exports"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  # Eksporty przed migracjami trzymamy 90 dni.
  lifecycle_rule {
    condition { age = 90 }
    action { type = "Delete" }
  }
  depends_on = [google_project_service.apis]
}

# Eksport i import wykonuje agent usługi Firestore, więc to on pisze i czyta pliki w buckecie.
resource "google_project_service_identity" "firestore" {
  provider   = google-beta
  service    = "firestore.googleapis.com"
  depends_on = [google_project_service.apis]
}

resource "google_storage_bucket_iam_member" "firestore_exports" {
  bucket = google_storage_bucket.exports.name
  role   = "roles/storage.admin"
  member = "serviceAccount:${google_project_service_identity.firestore.email}"
}
