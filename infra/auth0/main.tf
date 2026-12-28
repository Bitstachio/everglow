module "tenant" {
  source = "./modules/tenant"

  environment     = var.environment
  auth0_domain    = var.auth0_domain
  friendly_name   = var.friendly_name
  api_identifier  = var.api_identifier
  app_scheme      = var.app_scheme
  ios_bundle_id   = var.ios_bundle_id
  android_package = var.android_package

  admin_dashboard_url = var.admin_dashboard_url

  google_client_id     = var.google_client_id
  google_client_secret = var.google_client_secret
  apple_services_id    = var.apple_services_id
  apple_team_id        = var.apple_team_id
  apple_key_id         = var.apple_key_id
  apple_private_key    = var.apple_private_key

  resend_api_key     = var.resend_api_key
  email_from_address = var.email_from_address
  email_from_name    = var.email_from_name

  signup_email_code = var.signup_email_code
}
