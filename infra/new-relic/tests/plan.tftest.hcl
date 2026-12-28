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
