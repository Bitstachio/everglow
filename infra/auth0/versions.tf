# Auth0 tenant settings for Everglow. Separate from the AWS root in infra/:
# different credentials, different state, applied once per tenant.
#
#   terraform plan   → diff between this config and the tenant
#   terraform apply  → makes the tenant match
#
# The tenant itself is created in the Auth0 dashboard. This provider cannot
# create one. See README.md.

terraform {
  required_version = ">= 1.10"

  # Partial backend. Pass the environment file at init:
  #   terraform init -backend-config=backend/staging.hcl
  backend "s3" {}

  required_providers {
    auth0 = {
      source  = "auth0/auth0"
      version = "~> 1.66"
    }
  }
}

# Domain and machine-to-machine credentials come from AUTH0_DOMAIN,
# AUTH0_CLIENT_ID, and AUTH0_CLIENT_SECRET. Those belong to the Terraform
# application on this tenant, not to the API's Everglow Management client.
provider "auth0" {}
