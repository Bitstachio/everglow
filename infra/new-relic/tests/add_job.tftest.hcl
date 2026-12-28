# A job that is switched on later. plan.tftest.hcl always starts from nothing,
# where every id is still to come. Here the alerts already exist.

mock_provider "newrelic" {
  # A policy's id is a number, which the mock can't guess.
  mock_resource "newrelic_alert_policy" {
    defaults = { id = "1" }
  }
}

variables {
  environment    = "staging"
  account_id     = 1
  api_url        = "https://api.example.com"
  destination_id = "1"
  check_database = false
  optional_jobs  = []
}

run "before" {
  command = apply
  module {
    source = "./modules/environment"
  }
}

run "after" {
  command = plan
  module {
    source = "./modules/environment"
  }
  variables {
    optional_jobs = ["user.account.deletion_reconcile"]
  }
}
