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

# Domeny: główna (app_domain) serwuje aplikację, extra_domains też (np. nowa domena, zanim dostanie
# certyfikat), a redirect_domains przekierowują (301, z zachowaniem ścieżki) na domenę główną.
locals {
  hosting_domains = merge(
    { for d in var.extra_domains : d => null },
    { for d in var.redirect_domains : d => var.app_domain },
    { (var.app_domain) = null },
  )
}

resource "google_firebase_hosting_custom_domain" "domain" {
  for_each              = var.add_custom_domain ? local.hosting_domains : {}
  provider              = google-beta
  project               = var.project_id
  site_id               = google_firebase_hosting_site.brief.site_id
  custom_domain         = each.key
  redirect_target       = each.value
  wait_dns_verification = false
}

# Dotychczasowa domena zostaje tym samym zasobem (bez usuwania i ponownego certyfikatu).
moved {
  from = google_firebase_hosting_custom_domain.brief[0]
  to   = google_firebase_hosting_custom_domain.domain["dailybriew.certisec.net"]
}
