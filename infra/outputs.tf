output "run_url" {
  value = local.run_url
}

output "hosting_site_id" {
  value       = local.hosting_site_id
  description = "Zmienna FIREBASE_SITE w GitHubie."
}

output "github_variables" {
  description = "Wartości do ustawienia jako zmienne repozytorium (Settings → Secrets and variables → Actions → Variables)."
  value = {
    GCP_PROJECT_ID   = var.project_id
    GCP_REGION       = var.region
    GCP_WIF_PROVIDER = google_iam_workload_identity_pool_provider.github.name
    GCP_DEPLOYER_SA  = google_service_account.deployer.email
    FIREBASE_SITE    = local.hosting_site_id
  }
}

output "dns_records" {
  description = "Rekordy DNS do dodania u dostawcy domeny (pojawiają się po chwili; ponów `terraform apply` albo `terraform output`)."
  value       = var.add_custom_domain ? google_firebase_hosting_custom_domain.brief[0].required_dns_updates : null
}
