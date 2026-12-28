output "api_identifier" {
  value = auth0_resource_server.api.identifier
}

output "mobile_client_id" {
  value = auth0_client.mobile.client_id
}

output "management_client_id" {
  value = auth0_client.management.client_id
}

output "management_client_secret" {
  value     = auth0_client_credentials.management.client_secret
  sensitive = true
}

output "admin_dashboard_client_id" {
  value = one(auth0_client.admin_dashboard[*].client_id)
}

output "admin_dashboard_client_secret" {
  value     = one(auth0_client_credentials.admin_dashboard[*].client_secret)
  sensitive = true
}

output "email_sender" {
  description = "Who our emails come from. Null while Auth0 sends its own."
  value       = one(toset([for email in auth0_email_template.this : email.from]))
}

output "signup_check" {
  description = "How sign-up checks the email before it makes the account. Null when it doesn't."
  value       = one(auth0_connection.database.options[0].attributes[*].email[0].verification_method)
}
