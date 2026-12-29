# Alerts on the hosted API, in New Relic. Which rules there are, and their
# words, is in modules/environment/. How to apply: README.md.
#
# A root of its own: it shares the state bucket with infra/ and touches no AWS
# resource.

terraform {
  required_version = ">= 1.10"

  backend "s3" {
    bucket       = "everglow-terraform-state"
    key          = "new-relic/terraform.tfstate"
    region       = "us-east-1"
    encrypt      = true
    use_lockfile = true
  }

  required_providers {
    newrelic = {
      source  = "newrelic/newrelic"
      version = "~> 3.104"
    }
  }
}

provider "newrelic" {
  api_key    = var.api_key
  account_id = var.account_id
  region     = "US"
}

locals {
  environments = {
    staging = {
      api_url = "https://api-staging.everglow.social"
      # Jobs that render/staging.yaml switches on. A test compares the two.
      optional_jobs = [
        "event.gallery_close", "photo.hash_backfill",
        "storage.orphan_reconcile", "user.account.deletion_reconcile",
      ]
      check_database = false
    }
    production = {
      api_url        = "https://api.everglow.social"
      optional_jobs  = [] # as above, from render/production.yaml
      check_database = var.production_database_check
    }
  }
}

resource "newrelic_notification_destination" "email" {
  name = "Everglow alerts"
  type = "EMAIL"

  property {
    key   = "email"
    value = join(",", var.alert_emails)
  }
}

module "alerts" {
  source   = "./modules/environment"
  for_each = { for name, env in local.environments : name => env if name != "production" || var.production_enabled }

  account_id     = var.account_id
  environment    = each.key
  api_url        = each.value.api_url
  optional_jobs  = each.value.optional_jobs
  check_database = each.value.check_database
  destination_id = newrelic_notification_destination.email.id
}
