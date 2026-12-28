# Plans against a made-up Auth0, so it needs no tenant, no credentials and no real key.

mock_provider "auth0" {}

variables {
  environment    = "staging"
  auth0_domain   = "tenant.example.com"
  friendly_name  = "Example"
  api_identifier = "https://api.example.com"
}

run "no_code_by_default" {
  command = plan
  # The module itself, because only its outputs can be seen from the root.
  module {
    source = "./modules/tenant"
  }
  variables {
    app_scheme      = "example"
    ios_bundle_id   = "com.example.app"
    android_package = "com.example.app"
  }

  assert {
    condition     = length(auth0_connection.database.options[0].attributes) == 0
    error_message = "A tenant that didn't ask for the code must keep its sign-up as it is."
  }
}

run "asks_for_the_code_before_the_account" {
  command = plan
  module {
    source = "./modules/tenant"
  }
  variables {
    app_scheme        = "example"
    ios_bundle_id     = "com.example.app"
    android_package   = "com.example.app"
    signup_email_code = true
  }

  assert {
    condition     = auth0_connection.database.options[0].attributes[0].email[0].signup[0].verification[0].active
    error_message = "Sign-up must check the email before it makes the account."
  }
  assert {
    condition     = auth0_connection.database.options[0].attributes[0].email[0].signup[0].status == "required"
    error_message = "Nobody may sign up without an email."
  }
  assert {
    condition     = auth0_connection.database.options[0].attributes[0].email[0].verification_method == "otp"
    error_message = "The check must be a code, not a link."
  }
  assert {
    condition     = auth0_connection.database.options[0].attributes[0].email[0].identifier[0].active
    error_message = "People must still sign in with their email."
  }
}

run "refuses_the_code_without_an_email_service_on_staging" {
  command = plan
  variables {
    signup_email_code = true
  }

  expect_failures = [var.signup_email_code]
}

run "refuses_the_code_without_an_email_service_on_production" {
  command = plan
  variables {
    environment       = "production"
    signup_email_code = true
  }

  expect_failures = [var.signup_email_code]
}

run "allows_the_code_without_an_email_service_on_dev" {
  command = plan
  variables {
    environment       = "dev"
    signup_email_code = true
  }
}

# From the root, so that it fails when main.tf stops passing the setting on.
run "a_tenant_with_an_email_service_can_turn_the_code_on" {
  command = plan
  variables {
    resend_api_key    = "none"
    signup_email_code = true
  }

  assert {
    condition     = module.tenant.signup_check == "otp" && module.tenant.email_sender != null
    error_message = "A tenant that asked for the code must get it, together with the email service."
  }
}
