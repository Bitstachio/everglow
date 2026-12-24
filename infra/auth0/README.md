# Auth0 tenants

Terraform for the Auth0 settings that have to stay the same on every
Everglow tenant: Universal Login, the mobile application, the API, the
management client the API uses, and the login connections. AWS lives in
the parent [`infra/`](../README.md) folder. This root is separate because
it talks to Auth0, not AWS, and each tenant has its own state.

The tenants themselves are created in the Auth0 dashboard. This provider
cannot create a tenant, change its name, or change its region.

| Environment | Tenant | API identifier |
| --- | --- | --- |
| Dev | `dev-hr3web1pe4wofusq.us.auth0.com` | `https://api.everglow.com` |
| Staging | `everglow-staging.us.auth0.com` | `https://api-staging.everglow.social` |
| Production | `everglow-production.us.auth0.com` | `https://api.everglow.social` |

Apply staging first. The development tenant already has users and leftover
applications; import it and read the plan before applying. Do not point
Copilot or a mobile build at a new tenant until that tenant's apply has
finished and the outputs are in the environment.

## What this manages

- Tenant friendly name, locale, support contact, and logo
- New Universal Login
- Attack protection: brute-force protection and suspicious IP throttling.
  Breached password detection stays off; Auth0 includes it on Professional,
  and these tenants are on Essentials.
- `Everglow Mobile` (native, authorization code + rotating refresh tokens)
- `Everglow Management` (machine-to-machine) and its Management API scopes
- `Everglow API`, with a user grant for the mobile app and no machine grant
- Username-Password database connection, enabled only for the mobile app
- Google and Apple connections, when their secrets are in the tfvars.
  Google is on for the mobile app, and for the admin dashboard when
  `admin_dashboard_client_id` is set. **Set it before the next apply** once
  the dashboard has an application: an apply without it switches Google off
  there, and staff can't sign in.

Not managed here: the Terraform bootstrap application, leftover apps on
dev, users, the admin dashboard application, custom login domains, and
the Universal Login theme. After an apply, brand the tenant with
`pnpm run auth0:sync-theme` from `api/`, using that tenant's management
credentials.

## Bootstrap (once per tenant)

Terraform signs in as a machine-to-machine application that must already
exist. Create it in the dashboard; do not let this config manage the
application it authenticates as.

1. Applications → Create Application → Machine to Machine.
2. Name it `Everglow Terraform`.
3. Authorize it for the Auth0 Management API. Grant the scopes this
   config needs: clients, client grants, connections, resource servers,
   tenant settings, prompts, attack protection, and `read:client_keys`
   (so the management client secret can be read back).
4. Put the domain, client id, and client secret in the shell. Do not
   commit them.

```sh
export AUTH0_DOMAIN=everglow-staging.us.auth0.com
export AUTH0_CLIENT_ID=...
export AUTH0_CLIENT_SECRET=...
```

## State

Each tenant has its own state object in the same S3 bucket as the AWS
state (`infra/terraform-state.tf`):

| Environment | Key |
| --- | --- |
| Dev | `auth0/dev/terraform.tfstate` |
| Staging | `auth0/staging/terraform.tfstate` |
| Production | `auth0/production/terraform.tfstate` |

That state holds the management client secret and any social-login
secrets. The bucket is encrypted; treat read access to it as access to
those secrets. The IAM policy `everglow-terraform-state` must allow
these keys before the first init that uses the backend. Until that AWS
apply has landed, `terraform init -backend=false` still validates.

## Plan and apply

```sh
cd infra/auth0
cp environments/staging.tfvars.example environments/staging.tfvars
# fill Google / Apple secrets in the tfvars when those connections should be managed

export AWS_PROFILE=<your profile>
terraform init -backend-config=backend/staging.hcl
terraform plan  -var-file=environments/staging.tfvars
terraform apply -var-file=environments/staging.tfvars
```

Use the matching `backend/*.hcl` and `environments/*.tfvars` for the
tenant you mean. `AUTH0_DOMAIN` must be that same tenant.

Read the plan before applying. Anything it would destroy that you did
not mean to change is a reason to stop.

After apply:

```sh
terraform output mobile_client_id
terraform output -raw management_client_secret
```

Put the client ids and the management secret into that environment's
config (`api/.env`, Copilot secrets, EAS). Then run the theme sync
against the same tenant.

## Import an existing tenant

A tenant that already has these objects will refuse a create. Import
them, then plan. Ids are in the dashboard or the Management API.

```sh
terraform import -var-file=environments/dev.tfvars module.tenant.auth0_tenant.this 82f4f21b-017a-319d-92e7-2291c1ca36c4
terraform import -var-file=environments/dev.tfvars module.tenant.auth0_prompt.login 22f4f21b-017a-319d-92e7-2291c1ca36c4
terraform import -var-file=environments/dev.tfvars module.tenant.auth0_attack_protection.this 24940d4b-4bd4-44e7-894e-f92e4de36a40
terraform import -var-file=environments/dev.tfvars module.tenant.auth0_client.mobile <client id>
terraform import -var-file=environments/dev.tfvars module.tenant.auth0_client.management <client id>
terraform import -var-file=environments/dev.tfvars module.tenant.auth0_resource_server.api <resource server id>
terraform import -var-file=environments/dev.tfvars module.tenant.auth0_connection.database <connection id>
```

Also import the client credentials, grants, connection-client links, and
Google or Apple connections when those already exist. Tenant, prompt,
and attack protection accept any UUID; the others need the real id.

On a brand-new tenant, Auth0 still creates a Default App and a
Username-Password connection. Import that database connection. Leave
Default App unmanaged, or delete it in the dashboard after the Everglow
apps exist.

## Social login

Google and Apple are managed only when every secret for that connection
is set. Add this tenant's callback to the Google OAuth client and to the
Apple Services ID before turning the connection on:

`https://<tenant>.us.auth0.com/login/callback`

The Apple Services ID, Team ID, Key ID, and .p8 can be the same values
the API already uses as `APPLE_SIWA_*`. After apply, confirm the Apple
connection stores refresh tokens. Account deletion needs that
([docs/authentication.md](../../docs/authentication.md) §10.4).
