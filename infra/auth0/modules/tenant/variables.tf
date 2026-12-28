variable "environment" {
  type = string
}

variable "auth0_domain" {
  type = string
}

variable "friendly_name" {
  type = string
}

variable "api_identifier" {
  type = string
}

variable "app_scheme" {
  type = string
}

variable "ios_bundle_id" {
  type = string
}

variable "android_package" {
  type = string
}

variable "admin_dashboard_url" {
  type    = string
  default = ""
}

variable "google_client_id" {
  type    = string
  default = ""
}

variable "google_client_secret" {
  type      = string
  default   = ""
  sensitive = true
}

variable "apple_services_id" {
  type    = string
  default = ""
}

variable "apple_team_id" {
  type    = string
  default = ""
}

variable "apple_key_id" {
  type    = string
  default = ""
}

variable "apple_private_key" {
  type      = string
  default   = ""
  sensitive = true
}

variable "resend_api_key" {
  type      = string
  default   = ""
  sensitive = true
}

variable "email_from_address" {
  type    = string
  default = ""
}

variable "email_from_name" {
  type    = string
  default = ""
}

variable "signup_email_code" {
  type    = bool
  default = false
}
