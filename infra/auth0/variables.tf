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
