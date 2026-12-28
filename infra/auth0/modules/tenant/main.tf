# One Everglow Auth0 tenant: login settings, the mobile app, the admin
# dashboard, the API, the management client the API calls, and the connections
# those apps may use.
#
# Leftover applications on the development tenant (Synapse, test clients) are
# not managed here. Do not import them.

locals {
  manage_google = var.google_client_id != "" && var.google_client_secret != ""
  manage_apple = (
    var.apple_services_id != "" &&
    var.apple_team_id != "" &&
    var.apple_key_id != "" &&
    var.apple_private_key != ""
  )

  # A tenant without a dashboard leaves the URL empty and gets no application.
  manage_admin_dashboard = var.admin_dashboard_url != ""

  mobile_callbacks = [
    "${var.app_scheme}://${var.auth0_domain}/ios/${var.ios_bundle_id}/callback",
    "${var.app_scheme}://${var.auth0_domain}/android/${var.android_package}/callback",
  ]

  management_scopes = [
    "delete:users",
    "read:users",
    "read:user_idp_tokens",
    "create:user_tickets",
    "read:branding",
    "update:branding",
    "read:prompts",
    "update:prompts",
  ]
}

resource "auth0_tenant" "this" {
  friendly_name   = var.friendly_name
  enabled_locales = ["en"]
  support_email   = "safety@everglow.social"
  support_url     = "https://everglow.social"
  picture_url     = "https://everglow.social/everglow-icon-rounded.svg"

  flags {
    # A new application starts with no connections. Each connection below
    # names the apps that may use it.
    enable_client_connections = false
  }
}

resource "auth0_prompt" "login" {
  universal_login_experience = "new"
  identifier_first           = true
}

resource "auth0_attack_protection" "this" {
  suspicious_ip_throttling {
    enabled = true
    shields = ["admin_notification", "block"]
  }

  brute_force_protection {
    enabled      = true
    max_attempts = 10
    mode         = "count_per_identifier_and_ip"
    shields      = ["block", "user_notification"]
  }

  # Essentials includes brute-force protection and suspicious IP throttling.
  # Breached password detection starts on Professional, and Auth0 rejects
  # enabling it on this plan.
  breached_password_detection {
    enabled = false
    method  = "standard"
    shields = []
  }
}

resource "auth0_client" "mobile" {
  name              = "Everglow Mobile"
  app_type          = "native"
  is_first_party    = true
  oidc_conformant   = true
  cross_origin_auth = false
  grant_types       = ["authorization_code", "refresh_token"]

  callbacks           = local.mobile_callbacks
  allowed_logout_urls = local.mobile_callbacks

  jwt_configuration {
    alg                 = "RS256"
    lifetime_in_seconds = 36000
  }

  refresh_token {
    rotation_type                = "rotating"
    expiration_type              = "expiring"
    token_lifetime               = 2592000
    idle_token_lifetime          = 1296000
    infinite_token_lifetime      = false
    infinite_idle_token_lifetime = false
    leeway                       = 0
  }

  native_social_login {
    apple {
      enabled = false
    }
    facebook {
      enabled = false
    }
  }
}

resource "auth0_client_credentials" "mobile" {
  client_id             = auth0_client.mobile.id
  authentication_method = "none"
}

# The staff dashboard in admin/. Its paths are in admin/lib/auth/paths.ts.
resource "auth0_client" "admin_dashboard" {
  count = local.manage_admin_dashboard ? 1 : 0

  name              = "Everglow Admin Dashboard"
  app_type          = "regular_web"
  is_first_party    = true
  oidc_conformant   = true
  cross_origin_auth = false
  # No refresh tokens: a staff session ends within 12 hours.
  grant_types = ["authorization_code"]

  callbacks           = ["${var.admin_dashboard_url}/auth/callback"]
  allowed_logout_urls = ["${var.admin_dashboard_url}/sign-in"]

  jwt_configuration {
    alg = "RS256"
  }

  lifecycle {
    # The URL lives in a gitignored tfvars file. An apply from a machine that
    # doesn't have it would delete the application, and staff couldn't sign in.
    prevent_destroy = true
  }
}

resource "auth0_client_credentials" "admin_dashboard" {
  count = local.manage_admin_dashboard ? 1 : 0

  client_id             = auth0_client.admin_dashboard[0].id
  authentication_method = "client_secret_post"
}

resource "auth0_client" "management" {
  name            = "Everglow Management"
  app_type        = "non_interactive"
  is_first_party  = true
  oidc_conformant = true
  grant_types     = ["client_credentials"]

  jwt_configuration {
    alg = "RS256"
  }
}

resource "auth0_client_credentials" "management" {
  client_id             = auth0_client.management.id
  authentication_method = "client_secret_post"
}

resource "auth0_resource_server" "api" {
  name        = "Everglow API"
  identifier  = var.api_identifier
  signing_alg = "RS256"

  allow_offline_access                            = true
  skip_consent_for_verifiable_first_party_clients = true
  enforce_policies                                = false
  token_dialect                                   = "access_token"
  # At least 43200: a dashboard session lasts up to 12 hours and has no refresh token.
  token_lifetime         = 86400
  token_lifetime_for_web = 7200

  # User tokens need an explicit grant. Machine tokens are refused by the API
  # anyway; requiring a grant keeps a stray M2M app from minting one.
  subject_type_authorization {
    user {
      policy = "require_client_grant"
    }
    client {
      policy = "require_client_grant"
    }
  }
}

resource "auth0_client_grant" "mobile_api" {
  client_id    = auth0_client.mobile.id
  audience     = auth0_resource_server.api.identifier
  scopes       = []
  subject_type = "user"
}

resource "auth0_client_grant" "admin_dashboard_api" {
  count = local.manage_admin_dashboard ? 1 : 0

  client_id    = auth0_client.admin_dashboard[0].id
  audience     = auth0_resource_server.api.identifier
  scopes       = []
  subject_type = "user"
}

resource "auth0_client_grant" "management_api" {
  client_id = auth0_client.management.id
  audience  = "https://${var.auth0_domain}/api/v2/"
  scopes    = local.management_scopes
}

resource "auth0_connection" "database" {
  name     = "Username-Password-Authentication"
  strategy = "auth0"

  options {
    password_policy        = "good"
    brute_force_protection = true
    disable_signup         = false
    requires_username      = false

    # Auth0 makes the account only after the right code. The same setting turns the
    # "Forgot password" link into a code.
    dynamic "attributes" {
      for_each = var.signup_email_code ? [1] : []

      content {
        email {
          profile_required    = true
          verification_method = "otp"

          identifier {
            active = true
          }

          signup {
            status = "required"

            verification {
              active = true
            }
          }
        }
      }
    }
  }

  # When the emails can't be set up, the code must not go live either: nobody
  # could sign up.
  depends_on = [auth0_email_provider.resend, auth0_email_template.this]

  lifecycle {
    # Auth0 deletes a connection's users with it: every account with a password.
    prevent_destroy = true
  }
}

resource "auth0_connection" "google" {
  count = local.manage_google ? 1 : 0

  name     = "google-oauth2"
  strategy = "google-oauth2"

  options {
    client_id     = var.google_client_id
    client_secret = var.google_client_secret
    scopes        = ["email", "profile"]
  }
}

resource "auth0_connection" "apple" {
  count = local.manage_apple ? 1 : 0

  name     = "apple"
  strategy = "apple"

  options {
    client_id     = var.apple_services_id
    client_secret = var.apple_private_key
    team_id       = var.apple_team_id
    key_id        = var.apple_key_id
    scopes        = ["email", "name"]

    # Account deletion revokes the Apple refresh token. Without storing it,
    # only the access token is available and the unlink is incomplete.
    federated_connections_access_tokens {
      active = true
    }
  }
}

resource "auth0_connection_clients" "database" {
  connection_id   = auth0_connection.database.id
  enabled_clients = [auth0_client.mobile.id]
}

resource "auth0_connection_clients" "google" {
  count = local.manage_google ? 1 : 0

  connection_id = auth0_connection.google[0].id
  # This list is complete: an app that isn't in it loses Google. Staff sign in
  # to the admin dashboard with nothing else.
  enabled_clients = concat([auth0_client.mobile.id], auth0_client.admin_dashboard[*].id)
}

resource "auth0_connection_clients" "apple" {
  count = local.manage_apple ? 1 : 0

  connection_id   = auth0_connection.apple[0].id
  enabled_clients = [auth0_client.mobile.id]
}
