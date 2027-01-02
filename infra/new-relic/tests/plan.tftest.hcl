# Plans against a made-up New Relic, so it needs no account and no key.

mock_provider "newrelic" {
  # A policy's id is a number, which the mock can't guess.
  mock_resource "newrelic_alert_policy" {
    defaults = { id = "1" }
  }
}

variables {
  api_key      = "none"
  account_id   = 1
  alert_emails = ["alerts@example.com"]
}

run "only_staging_by_default" {
  command = plan

  assert {
    condition     = join(",", keys(module.alerts)) == "staging"
    error_message = "Production must stay off until production_enabled is true."
  }
  assert {
    condition     = join(",", keys(module.alerts["staging"].monitors)) == "server"
    error_message = "Staging's database must not be asked from outside: that keeps it awake."
  }
}

run "launch_does_not_ask_the_database" {
  command = plan
  variables {
    production_enabled = true
  }

  assert {
    condition     = join(",", keys(module.alerts["production"].monitors)) == "server"
    error_message = "Asking production's database has a switch of its own."
  }
}

run "database_check" {
  command = plan
  variables {
    production_enabled        = true
    production_database_check = true
  }

  assert {
    condition     = join(",", keys(module.alerts["production"].monitors)) == "database,server"
    error_message = "production_database_check must add the database monitor."
  }
}

run "emails_have_plain_text" {
  command = apply

  # Those characters may arrive as codes, such as &#x27; for an apostrophe.
  assert {
    condition     = alltrue([for rule in values(module.alerts["staging"].rules) : !can(regex("['\"&<>]", "${rule.name}${rule.what}${rule.means}${rule.first}"))])
    error_message = "Leave quotes, & and < out of the emails."
  }
}

# New Relic checks these only during apply. The docs differ in places, so each
# limit here is the strictest one: the provider's page for
# newrelic_nrql_alert_condition, and New Relic's "Create NRQL alert conditions".
run "rules_stay_within_the_limits" {
  command = plan
  module {
    source = "./modules/environment"
  }
  variables {
    environment    = "staging"
    api_url        = "https://api.example.com"
    destination_id = "1"
    check_database = true
    # Every optional job, so their rules are checked before one is switched on.
    optional_jobs = [
      "event.gallery_close", "photo.hash_backfill", "report.evidence_job",
      "storage.orphan_reconcile", "user.account.deletion_reconcile",
    ]
  }

  assert {
    condition = alltrue([for rule in values(newrelic_nrql_alert_condition.this) :
      rule.aggregation_window >= 30 && rule.aggregation_window <= 7200 && rule.aggregation_window % 15 == 0
    ])
    error_message = "The window must be 30 seconds to 2 hours, in steps of 15 seconds."
  }
  assert {
    condition = alltrue([for rule in values(newrelic_nrql_alert_condition.this) : rule.slide_by == null ? true :
      rule.slide_by >= 30 && rule.slide_by < rule.aggregation_window && rule.aggregation_window % rule.slide_by == 0
    ])
    error_message = "slide must be at least 30, smaller than the window, and divide it."
  }
  assert {
    condition = alltrue([for rule in values(newrelic_nrql_alert_condition.this) : rule.slide_by == null ? true :
      rule.aggregation_window <= 3600 || rule.slide_by >= rule.aggregation_window / 24
    ])
    error_message = "For a window over an hour, slide must be at least window / 24."
  }
  assert {
    condition = alltrue([for rule in values(newrelic_nrql_alert_condition.this) :
      rule.critical[0].threshold_duration >= 60 && rule.critical[0].threshold_duration <= 7200 &&
      rule.critical[0].threshold_duration % rule.aggregation_window == 0
    ])
    error_message = "duration must be 1 minute to 2 hours, and a multiple of the window."
  }
  assert {
    condition = alltrue([for rule in values(newrelic_nrql_alert_condition.this) : rule.expiration_duration == null ? true :
      rule.expiration_duration >= 30 && rule.expiration_duration <= 172800
    ])
    error_message = "silent_after must be 30 seconds to 48 hours."
  }
  assert {
    condition     = alltrue([for lines in values(newrelic_one_dashboard.lines) : length(lines.page) <= 25])
    error_message = "A dashboard holds 25 pages. Let rules share one with `page`."
  }
  assert {
    condition     = alltrue([for triggers in output.email_triggers : strcontains(triggers, "ACTIVATED")])
    error_message = "New Relic refuses an email that doesn't also go out when an alert starts (ACTIVATED)."
  }
  assert {
    condition     = length(setsubtract(keys(local.all_jobs), keys(local.jobs))) == 0
    error_message = "Name every optional job in this run."
  }
}

run "one_lost_notification_is_enough" {
  command = plan

  # Without the statuses it would write about every short trouble at Expo, which is tried again.
  assert {
    condition = strcontains(
      module.alerts["staging"].rules["notifications.key_refused"].query,
      "event = 'notification.expo.request_failed' AND status IN (401, 403)",
    )
    error_message = "Only 401 and 403 mean that trying again does not help."
  }
  assert {
    condition     = module.alerts["staging"].rules["notifications.given_up"].threshold == 1
    error_message = "One given-up notification must send an email: with few users, more are never reached."
  }
}
