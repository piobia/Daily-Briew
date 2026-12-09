# Firebase Hosting: subdomena z darmowym certyfikatem, przekierowująca ruch na Cloud Run.
locals {
  hosting_site_id = "${var.project_id}-brief"
}

resource "google_firebase_project" "this" {
  provider   = google-beta
  project    = var.project_id
  depends_on = [google_project_service.apis]
}

resource "google_firebase_hosting_site" "brief" {
  provider   = google-beta
  project    = var.project_id
  site_id    = local.hosting_site_id
  depends_on = [google_firebase_project.this]
}

resource "google_firebase_hosting_custom_domain" "brief" {
  count                 = var.add_custom_domain ? 1 : 0
  provider              = google-beta
  project               = var.project_id
  site_id               = google_firebase_hosting_site.brief.site_id
  custom_domain         = var.app_domain
  wait_dns_verification = false
}
