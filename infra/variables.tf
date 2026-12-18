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
  description = "Subdomena aplikacji, np. dailybrief.certisec.net."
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

variable "microsoft_client_id" {
  type        = string
  default     = ""
  description = "Etap 4: Application (client) ID aplikacji w Microsoft Entra (konta Outlook). Puste = przycisk Microsoft ukryty."
}

variable "extra_domains" {
  type        = list(string)
  default     = []
  description = "Dodatkowe domeny serwujące aplikację (np. nowa domena przed przełączeniem)."
}

variable "redirect_domains" {
  type        = list(string)
  default     = []
  description = "Stare domeny, które przekierowują na app_domain."
}

variable "add_custom_domain" {
  type        = bool
  default     = true
  description = "Czy Terraform ma dodać subdomenę do Firebase Hosting."
}

variable "alert_email" {
  type        = string
  default     = ""
  description = "Adres na alerty (błędy aplikacji, budżet). Pusty = bez alertów."
}

variable "billing_account_id" {
  type        = string
  default     = ""
  description = "Konto rozliczeniowe (np. 016E38-1E3DC0-3ACE25) dla alertu budżetu. Puste = bez budżetu."
}

variable "monthly_budget" {
  type        = number
  default     = 30
  description = "Miesięczny budżet w walucie konta rozliczeniowego (powiadomienia przy 50%, 90% i 100%)."
}

variable "budget_currency" {
  type        = string
  default     = "PLN"
  description = "Waluta konta rozliczeniowego (musi się zgadzać z kontem)."
}

variable "test_google_oauth_client_id" {
  type        = string
  default     = ""
  description = "Client ID osobnego klienta OAuth dla środowiska testowego. Puste = bez środowiska testowego."
}

variable "turnstile_site_key" {
  type        = string
  default     = ""
  description = "Klucz witryny Cloudflare Turnstile dla formularza rejestracji (jawny). Pusty = wnioski nieprzyjmowane na produkcji."
}
