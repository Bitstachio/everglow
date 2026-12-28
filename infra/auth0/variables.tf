variable "environment" {
  description = "Which tenant this apply targets: dev, staging, or production."
  type        = string

  validation {
    condition     = contains(["dev", "staging", "production"], var.environment)
    error_message = "environment must be dev, staging, or production."
  }
}

variable "auth0_domain" {
  description = "Bare tenant host, for example everglow-staging.us.auth0.com. Must match AUTH0_DOMAIN."
  type        = string
}

variable "friendly_name" {
  description = "Name shown in the Auth0 dashboard tenant switcher."
  type        = string
}

variable "api_identifier" {
  description = "Everglow API identifier (AUTH0_AUDIENCE). Unique per tenant so a token from one environment is refused by another."
  type        = string
}

variable "app_scheme" {
  description = "Custom URL scheme of the mobile app. Must match mobile/app.json."
  type        = string
  default     = "everglowmobile"
}

variable "ios_bundle_id" {
  description = "iOS bundle identifier. Must match mobile/app.json."
  type        = string
  default     = "social.everglow.app"
}

variable "android_package" {
  description = "Android package name. Must match mobile/app.json."
  type        = string
  default     = "social.everglow.app"
}

variable "admin_dashboard_url" {
  description = "Where the admin dashboard runs (its APP_BASE_URL), with nothing after the host. Leave empty where there is no dashboard."
  type        = string
  default     = ""

  validation {
    condition = (
      var.admin_dashboard_url == "" ||
      can(regex("^https://[a-z0-9.-]+$", var.admin_dashboard_url)) ||
      (var.environment == "dev" && can(regex("^http://localhost:[0-9]+$", var.admin_dashboard_url)))
    )
    error_message = "admin_dashboard_url must look like https://admin.example.com, with no path and no slash at the end. Only dev may use http://localhost:<port>."
  }

  validation {
    condition     = var.admin_dashboard_url == "" || (var.google_client_id != "" && var.google_client_secret != "")
    error_message = "admin_dashboard_url also needs google_client_id and google_client_secret: staff sign in with Google only."
  }
}

variable "google_client_id" {
  description = "Google OAuth client id for this tenant. Leave empty to skip managing the Google connection."
  type        = string
  default     = ""
}

variable "google_client_secret" {
  description = "Google OAuth client secret. Set in the gitignored tfvars, never committed."
  type        = string
  default     = ""
  sensitive   = true
}

variable "apple_services_id" {
  description = "Sign in with Apple Services ID (the Client ID on the Auth0 Apple connection). Leave empty to skip managing Apple."
  type        = string
  default     = ""
}

variable "apple_team_id" {
  description = "Apple Developer Team ID."
  type        = string
  default     = ""
}

variable "apple_key_id" {
  description = "Sign in with Apple key id."
  type        = string
  default     = ""
}

variable "apple_private_key" {
  description = "Sign in with Apple .p8 private key, PEM. Set in the gitignored tfvars."
  type        = string
  default     = ""
  sensitive   = true
}

variable "resend_api_key" {
  description = "Resend API key for this tenant's emails, with sending access only. Leave empty to let Auth0 send them, which is for testing. Set in the gitignored tfvars, never committed."
  type        = string
  default     = ""
  sensitive   = true
}

variable "email_from_address" {
  description = "Address our emails come from. Its domain must be verified in Resend."
  type        = string
  default     = "no-reply@mail.everglow.social"

  validation {
    condition     = can(regex("^[^@<>\\s]+@[a-z0-9-]+(\\.[a-z0-9-]+)+$", var.email_from_address))
    error_message = "email_from_address must be a plain address, such as no-reply@mail.example.com. The name goes in email_from_name."
  }
}

variable "email_from_name" {
  description = "Name our emails come from."
  type        = string
  default     = "Everglow"

  validation {
    condition     = can(regex("^[A-Za-z0-9][A-Za-z0-9 ]*$", var.email_from_name))
    error_message = "email_from_name may have letters, numbers and spaces only."
  }
}

variable "signup_email_code" {
  description = "Ask for a code from the email before someone can create an account with a password. Also sends a code instead of a link for a forgotten password."
  type        = bool
  default     = false

  validation {
    condition     = !var.signup_email_code || var.environment == "dev" || var.resend_api_key != ""
    error_message = "signup_email_code also needs resend_api_key on staging and production: Auth0's own emails are for testing, and nobody can sign up without the code."
  }
}
