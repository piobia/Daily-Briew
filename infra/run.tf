locals {
  # Adres run.app jest deterministyczny: https://USŁUGA-NUMER_PROJEKTU.REGION.run.app
  run_url = "https://brief-${data.google_project.this.number}.${var.region}.run.app"
}

resource "google_cloud_run_v2_service" "brief" {
  name     = "brief"
  location = var.region
  # Firebase Hosting wymaga ingress „All” i publicznego wywołania. Ochrona jest w aplikacji.
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = true

  template {
    service_account                  = google_service_account.runtime.email
    timeout                          = "300s"
    max_instance_request_concurrency = 20
    scaling {
      min_instance_count = 0
      max_instance_count = 2
    }
    containers {
      # Obraz startowy. Właściwy obraz wdraża GitHub Actions (Terraform go nie nadpisuje).
      image = "us-docker.pkg.dev/cloudrun/container/hello"
      resources {
        limits   = { cpu = "1", memory = "1Gi" }
        cpu_idle = true
      }
      env {
        name  = "APP_ORIGIN"
        value = "https://${var.app_domain}"
      }
      env {
        name  = "ALLOWED_EMAILS"
        value = join(",", var.allowed_emails)
      }
      env {
        name  = "GOOGLE_CLIENT_ID"
        value = var.google_oauth_client_id
      }
      env {
        name  = "TICK_AUDIENCE"
        value = local.run_url
      }
      env {
        name  = "INVOKER_SA_EMAIL"
        value = google_service_account.invoker.email
      }
      env {
        name  = "GCP_PROJECT_ID"
        value = var.project_id
      }
      env {
        name  = "KEYS_DATABASE"
        value = google_firestore_database.keys.name
      }
      env {
        name  = "USER_KEYS_KMS_KEY"
        value = google_kms_crypto_key.user_keys.id
      }
      env {
        name = "GOOGLE_CLIENT_SECRET"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.s["google-oauth-client-secret"].secret_id
            version = "latest"
          }
        }
      }
      env {
        # Etap 3: klucz Claude. Dopóki sekret ma wartość PLACEHOLDER, aplikacja składa brief awaryjny.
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
        # Nazwa wpisana na sztywno, żeby usługa nie zależała od utworzenia kolejki.
        name  = "TASKS_QUEUE"
        value = "brief-generate"
      }
      env {
        # Etap 5: klucz Speechify. PLACEHOLDER = bez nagrań (aplikacja czyta głosem przeglądarki).
        name = "SPEECHIFY_API_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.s["speechify-api-key"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name  = "AUDIO_BUCKET"
        value = google_storage_bucket.audio.name
      }
      env {
        # Formularz rejestracji: klucz witryny Turnstile (jawny) i klucz tajny z Secret Managera.
        name  = "TURNSTILE_SITE_KEY"
        value = var.turnstile_site_key
      }
      env {
        name = "TURNSTILE_SECRET_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.s["turnstile-secret-key"].secret_id
            version = "latest"
          }
        }
      }
      env {
        # Etap 4: klucze Web Push jako JSON {publicKey, privateKey}. PLACEHOLDER = powiadomienia wyłączone.
        name = "VAPID_KEYS"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.s["vapid-private-key"].secret_id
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
    google_project_service.apis,
    google_secret_manager_secret_version.placeholder,
    google_secret_manager_secret_iam_member.runtime_secrets,
  ]
}

resource "google_cloud_run_v2_service_iam_member" "public" {
  name     = google_cloud_run_v2_service.brief.name
  location = var.region
  role     = "roles/run.invoker"
  member   = "allUsers"
}

resource "google_cloud_run_v2_service_iam_member" "deployer" {
  name     = google_cloud_run_v2_service.brief.name
  location = var.region
  role     = "roles/run.developer"
  member   = google_service_account.deployer.member
}

# --- Cloud Tasks: kolejka generowania briefów (używana od etapu 3) ---
resource "google_cloud_tasks_queue" "generate" {
  name     = "brief-generate"
  location = var.region
  rate_limits {
    max_concurrent_dispatches = 2
    max_dispatches_per_second = 1
  }
  retry_config {
    max_attempts  = 5
    min_backoff   = "10s"
    max_backoff   = "300s"
    max_doublings = 3
  }
  depends_on = [google_project_service.apis]
}

resource "google_cloud_tasks_queue_iam_member" "runtime_enqueue" {
  name     = google_cloud_tasks_queue.generate.name
  location = var.region
  role     = "roles/cloudtasks.enqueuer"
  member   = google_service_account.runtime.member
}

# --- Cloud Scheduler: zegar co 5 minut ---
resource "google_cloud_scheduler_job" "tick" {
  name             = "brief-tick"
  region           = var.region
  schedule         = "*/5 * * * *"
  time_zone        = "Europe/Warsaw"
  attempt_deadline = "60s"
  http_target {
    http_method = "POST"
    uri         = "${local.run_url}/api/tick"
    oidc_token {
      service_account_email = google_service_account.invoker.email
      audience              = local.run_url
    }
  }
  retry_config {
    retry_count = 0
  }
  depends_on = [google_project_service.apis]
}
