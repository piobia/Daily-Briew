# Etap 7: alerty. Wszystko opcjonalne: bez alert_email / billing_account_id nic nie powstaje.

resource "google_monitoring_notification_channel" "email" {
  count        = var.alert_email == "" ? 0 : 1
  display_name = "DailyBrief: e-mail"
  type         = "email"
  labels       = { email_address = var.alert_email }
  depends_on   = [google_project_service.apis]
}

# Błąd w aplikacji (wpis ERROR w logach usługi Cloud Run). Logi nie zawierają treści maili.
resource "google_monitoring_alert_policy" "app_errors" {
  count        = var.alert_email == "" ? 0 : 1
  display_name = "DailyBrief: błędy aplikacji"
  combiner     = "OR"
  conditions {
    display_name = "Wpis ERROR w logach usługi brief"
    condition_matched_log {
      filter = <<-EOT
        resource.type="cloud_run_revision"
        resource.labels.service_name="brief"
        severity>=ERROR
      EOT
    }
  }
  alert_strategy {
    notification_rate_limit { period = "3600s" }
    auto_close = "86400s"
  }
  notification_channels = [google_monitoring_notification_channel.email[0].id]
  documentation {
    content   = "Sprawdź logi: gcloud logging read 'resource.labels.service_name=brief AND severity>=ERROR' --project=${var.project_id} --limit=20 --freshness=1d"
    mime_type = "text/markdown"
  }
}

# Budżet miesięczny: e-mail do administratorów konta rozliczeniowego przy 50%, 75%, 90% i 100%.
resource "google_billing_budget" "monthly" {
  count           = var.billing_account_id == "" ? 0 : 1
  billing_account = var.billing_account_id
  display_name    = "DailyBrief: budżet miesięczny"
  budget_filter {
    projects = ["projects/${data.google_project.this.number}"]
  }
  amount {
    specified_amount {
      currency_code = var.budget_currency
      units         = tostring(var.monthly_budget)
    }
  }
  threshold_rules { threshold_percent = 0.5 }
  threshold_rules { threshold_percent = 0.75 }
  threshold_rules { threshold_percent = 0.9 }
  threshold_rules { threshold_percent = 1.0 }
  all_updates_rule {
    monitoring_notification_channels = var.alert_email == "" ? [] : [google_monitoring_notification_channel.email[0].id]
    disable_default_iam_recipients   = false
  }
  depends_on = [google_project_service.apis]
}
