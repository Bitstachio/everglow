output "auth0_domain" {
  description = "Tenant host to put in AUTH0_DOMAIN and EXPO_PUBLIC_AUTH0_DOMAIN."
  value       = var.auth0_domain
}

output "api_identifier" {
  description = "API identifier to put in AUTH0_AUDIENCE and EXPO_PUBLIC_AUTH0_AUDIENCE."
  value       = module.tenant.api_identifier
}

output "mobile_client_id" {
  description = "Everglow Mobile client id (AUTH0_NATIVE_CLIENT_ID / EXPO_PUBLIC_AUTH0_CLIENT_ID)."
  value       = module.tenant.mobile_client_id
}

output "management_client_id" {
  description = "Everglow Management client id (AUTH0_MANAGEMENT_CLIENT_ID)."
  value       = module.tenant.management_client_id
}

output "management_client_secret" {
  description = "Everglow Management client secret. Copy it into the environment's secret store; do not commit it."
  value       = module.tenant.management_client_secret
  sensitive   = true
}

output "admin_dashboard_client_id" {
  description = "Everglow Admin Dashboard client id (AUTH0_CLIENT_ID on the dashboard, AUTH0_ADMIN_CLIENT_ID on the API)."
  value       = module.tenant.admin_dashboard_client_id
}

output "admin_dashboard_client_secret" {
  description = "Everglow Admin Dashboard client secret (AUTH0_CLIENT_SECRET on the dashboard). Do not commit it."
  value       = module.tenant.admin_dashboard_client_secret
  sensitive   = true
}
