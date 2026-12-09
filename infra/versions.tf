terraform {
  required_version = ">= 1.9"
  required_providers {
    google      = { source = "hashicorp/google", version = "~> 7.0" }
    google-beta = { source = "hashicorp/google-beta", version = "~> 7.0" }
  }
  # Stan w buckecie GCS tworzonym przez `npm run bootstrap` (plik backend.hcl).
  backend "gcs" {}
}

provider "google" {
  project = var.project_id
  region  = var.region
  # Logowanie kontem użytkownika (ADC): API Firebase wymagają projektu rozliczeniowego w nagłówku.
  user_project_override = true
  billing_project       = var.project_id
}

provider "google-beta" {
  project = var.project_id
  region  = var.region
  # Logowanie kontem użytkownika (ADC): API Firebase wymagają projektu rozliczeniowego w nagłówku.
  user_project_override = true
  billing_project       = var.project_id
}

data "google_project" "this" {}
