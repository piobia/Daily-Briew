variable "project_id" {
  type        = string
  description = "Identyfikator projektu GCP."
}

variable "region" {
  type    = string
  default = "europe-central2"
}

variable "app_domain" {
  type        = string
  description = "Subdomena aplikacji, np. dailybriew.certisec.net."
}

variable "allowed_emails" {
  type        = list(string)
  description = "Adresy Google, które mogą się logować."
}

variable "github_repo" {
  type        = string
  description = "Repozytorium w formacie właściciel/nazwa (wielkość liter jak na GitHubie)."
}

variable "google_oauth_client_id" {
  type        = string
  description = "Client ID klienta OAuth typu Web (z konsoli, patrz README)."
}

variable "add_custom_domain" {
  type        = bool
  default     = true
  description = "Czy Terraform ma dodać subdomenę do Firebase Hosting."
}
