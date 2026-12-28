# Plans against a made-up Auth0, so it needs no tenant, no credentials and no real key.
# The module itself, because only its outputs can be seen from the root.

mock_provider "auth0" {}

variables {
  environment    = "staging"
  auth0_domain   = "tenant.example.com"
  friendly_name  = "Example"
  api_identifier = "https://api.example.com"

  app_scheme      = "example"
  ios_bundle_id   = "com.example.app"
  android_package = "com.example.app"

  email_from_address = "no-reply@mail.example.com"
  email_from_name    = "Example"
}

run "auth0_sends_the_emails_without_a_key" {
  command = plan
  module {
    source = "./modules/tenant"
  }

  assert {
    condition     = length(auth0_email_provider.resend) == 0 && length(auth0_email_template.this) == 0
    error_message = "A tenant without a key must keep Auth0's own emails."
  }
}

run "resend_sends_the_emails_with_a_key" {
  command = plan
  module {
    source = "./modules/tenant"
  }
  variables {
    resend_api_key = "none"
  }

  assert {
    condition     = auth0_email_provider.resend[0].name == "resend" && auth0_email_provider.resend[0].enabled
    error_message = "The emails must go through Resend."
  }
  assert {
    condition     = auth0_email_provider.resend[0].default_from_address == "no-reply@mail.example.com"
    error_message = "An email without a text of ours must come from our address too."
  }
  assert {
    condition     = alltrue([for email in auth0_email_template.this : email.enabled && email.from == "Example <no-reply@mail.example.com>"])
    error_message = "Every email must be on, and come from our name and address."
  }
  assert {
    condition = alltrue([
      for name, email in auth0_email_template.this :
      strcontains(email.body, "{{ code }}") == endswith(name, "_by_code") &&
      strcontains(email.body, "{{ url }}") != endswith(name, "_by_code")
    ])
    error_message = "An email needs its code or its link, or nobody can go on from it."
  }
}

# From the root, so that it fails when main.tf stops passing a setting on.
run "a_tenants_settings_reach_its_emails" {
  command = plan
  variables {
    resend_api_key = "none"
  }

  assert {
    condition     = module.tenant.email_sender == "Example <no-reply@mail.example.com>"
    error_message = "A tenant with a key must send its emails through Resend, from its own name and address."
  }
}

run "refuses_a_name_in_the_address" {
  command = plan
  variables {
    email_from_address = "Example <no-reply@mail.example.com>"
  }

  expect_failures = [var.email_from_address]
}
