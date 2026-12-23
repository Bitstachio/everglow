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
