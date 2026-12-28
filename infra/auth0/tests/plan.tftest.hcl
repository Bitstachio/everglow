# Plans against a made-up Auth0, so it needs no tenant and no credentials.

mock_provider "auth0" {}

variables {
  environment    = "staging"
  auth0_domain   = "tenant.example.com"
  friendly_name  = "Example"
  api_identifier = "https://api.example.com"
}

run "no_dashboard_by_default" {
  command = plan

  assert {
    condition     = output.admin_dashboard_client_id == null
    error_message = "A tenant without admin_dashboard_url must get no dashboard application."
  }
}

run "dashboard_signs_in_with_google_only" {
  # Not an apply: the test couldn't clean up after it, because Terraform refuses
  # to destroy the dashboard's application. So the plan needs ids to compare.
  command = plan

  override_resource {
    target          = auth0_client.mobile
    override_during = plan
    values          = { id = "mobile" }
  }
  override_resource {
    target          = auth0_client.admin_dashboard
    override_during = plan
    values          = { id = "dashboard" }
  }

  # The module itself, because only its outputs can be seen from the root.
  module {
    source = "./modules/tenant"
  }
  variables {
    admin_dashboard_url  = "https://admin.example.com"
    app_scheme           = "example"
    ios_bundle_id        = "com.example.app"
    android_package      = "com.example.app"
    google_client_id     = "none"
    google_client_secret = "none"
    apple_services_id    = "none"
    apple_team_id        = "none"
    apple_key_id         = "none"
    apple_private_key    = "none"
  }

  assert {
    condition     = join(",", auth0_client.admin_dashboard[0].callbacks) == "https://admin.example.com/auth/callback"
    error_message = "The callback must be the dashboard's own, as in admin/lib/auth/paths.ts."
  }
  assert {
    condition     = join(",", auth0_client.admin_dashboard[0].allowed_logout_urls) == "https://admin.example.com/sign-in"
    error_message = "Signing out must lead to the dashboard's sign-in page."
  }
  assert {
    condition     = join(",", auth0_client.admin_dashboard[0].grant_types) == "authorization_code"
    error_message = "The dashboard must not get refresh tokens or any other grant."
  }
  assert {
    condition     = auth0_client_grant.admin_dashboard_api[0].subject_type == "user"
    error_message = "The dashboard may call the API for a person only, never as a machine."
  }
  assert {
    condition     = auth0_connection_clients.google[0].enabled_clients == toset(["mobile", "dashboard"])
    error_message = "Google must be on for the phone app and for the dashboard."
  }
  assert {
    condition     = !contains(setunion(auth0_connection_clients.database.enabled_clients, auth0_connection_clients.apple[0].enabled_clients), "dashboard")
    error_message = "Passwords and Apple must stay off for the dashboard."
  }
}

run "refuses_a_dashboard_without_google" {
  command = plan
  variables {
    admin_dashboard_url = "https://admin.example.com"
  }

  expect_failures = [var.admin_dashboard_url]
}

run "refuses_a_slash_at_the_end" {
  command = plan
  variables {
    admin_dashboard_url  = "https://admin.example.com/"
    google_client_id     = "none"
    google_client_secret = "none"
  }

  expect_failures = [var.admin_dashboard_url]
}

run "refuses_localhost_outside_dev" {
  command = plan
  variables {
    admin_dashboard_url  = "http://localhost:3100"
    google_client_id     = "none"
    google_client_secret = "none"
  }

  expect_failures = [var.admin_dashboard_url]
}
