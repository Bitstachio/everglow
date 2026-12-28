# Auth0 tenants

Terraform for the Auth0 settings that have to stay the same on every
Everglow tenant: Universal Login, the mobile application, the admin
dashboard's application, the API, the management client the API uses, and
the login connections. AWS lives in the parent [`infra/`](../README.md)
folder. This root is separate because it talks to Auth0, not AWS, and each
tenant has its own state.

The tenants themselves are created in the Auth0 dashboard. This provider
cannot create a tenant, change its name, or change its region.

| Environment | Tenant | API identifier |
| --- | --- | --- |
| Dev | `dev-hr3web1pe4wofusq.us.auth0.com` | `https://api.everglow.com` |
| Staging | `everglow-staging.us.auth0.com` | `https://api-staging.everglow.social` |
| Production | `everglow-production.us.auth0.com` | `https://api.everglow.social` |

Apply staging first. The development tenant already has users and leftover
applications; import it and read the plan before applying. Do not point
Render or a mobile build at a new tenant until that tenant's apply has
finished and the outputs are in the environment.

## What this manages

- Tenant friendly name, locale, support contact, and logo
- New Universal Login
- Attack protection: brute-force protection and suspicious IP throttling.
  Breached password detection stays off; Auth0 includes it on Professional,
  and these tenants are on Essentials.
- `Everglow Mobile` (native, authorization code + rotating refresh tokens)
- `Everglow Management` (machine-to-machine) and its Management API scopes
- `Everglow Admin Dashboard` (regular web, authorization code only), when
  `admin_dashboard_url` is set
- `Everglow API`, with a user grant for the mobile app and the dashboard, and
  no machine grant
- Username-Password database connection, enabled only for the mobile app.
  With `signup_email_code`, sign-up asks for a code from the email. See
  [Email code at sign-up](#email-code-at-sign-up)
- Google and Apple connections, when their secrets are in the tfvars.
  Both are on for the mobile app. The dashboard gets Google only.
- The email service (Resend) and our own email texts, when `resend_api_key`
  is set. See [Emails](#emails)

Not managed here: the Terraform bootstrap application, leftover apps on
dev, users, custom login domains, and the Universal Login theme. After an
apply, brand the tenant with `pnpm run auth0:sync-theme` from `api/`, using
that tenant's management credentials.

## Bootstrap (once per tenant)

Terraform signs in as a machine-to-machine application that must already
exist. Create it in the dashboard; do not let this config manage the
application it authenticates as.

1. Applications → Create Application → Machine to Machine.
2. Name it `Everglow Terraform`.
3. Authorize it for the Auth0 Management API. Grant the scopes this
   config needs: clients, client grants, connections, resource servers,
   tenant settings, prompts, attack protection, and `read:client_keys`
   (so the management client secret can be read back). A tenant with a
   Resend key also needs `create`, `read`, `update` and `delete` for
   `email_provider`, and `create`, `read` and `update` for
   `email_templates`.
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

That state holds the management client secret, any social-login
secrets, and the Resend key. The bucket is encrypted; treat read access to it as access to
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
config (`api/.env`, Render, EAS). Then run the theme sync
against the same tenant.

`terraform test` checks this folder against a made-up Auth0. It needs no
tenant and no credentials.

## The admin dashboard

Set `admin_dashboard_url` in the tenant's tfvars to the address the dashboard
runs at, with nothing after the host. Only dev may use `http://localhost:3100`.
It needs `google_client_id` and `google_client_secret` too, because staff sign
in with Google only. After the apply:

```sh
terraform output -raw admin_dashboard_client_id
terraform output -raw admin_dashboard_client_secret
```

[admin/docs/deploy.md](../../admin/docs/deploy.md) says where the two go.

- **Terraform refuses to delete the application.** When a plan stops with
  "Instance cannot be destroyed", `admin_dashboard_url` is probably missing
  from your tfvars. To remove the dashboard on purpose, take out
  `prevent_destroy` first.
- **A dashboard application that was made by hand** loses Google at that apply.
  Move the dashboard and the API's `AUTH0_ADMIN_CLIENT_ID` to the new client id,
  sign in once, then delete the old application in Auth0.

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

A tenant may have a Google connection already, listed under
Authentication → Social. Fill in the Google values in the tfvars, then import
it and its list of applications. Both take the connection id:

```sh
terraform import -var-file=environments/staging.tfvars 'module.tenant.auth0_connection.google[0]' <connection id>
terraform import -var-file=environments/staging.tfvars 'module.tenant.auth0_connection_clients.google[0]' <connection id>
```

Also import the client credentials, grants, other connection-client links,
and the Apple connection when those already exist. Tenant, prompt, and
attack protection accept any UUID; the others need the real id.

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

## Emails

Auth0 sends the emails to confirm an address, to choose a new password and
to unblock an account. Its own service is
[for testing only](https://auth0.com/docs/customize/email/smtp-email-providers):
10 emails a minute, from Auth0's address, with Auth0's texts. With
`resend_api_key` in a tenant's tfvars, Resend sends them instead, from
`email_from_name` and `email_from_address`, with the texts in
`modules/tenant/emails.tf`. An email service that someone set up by hand in
that tenant is replaced.

### Set it up

1. In Resend, add the domain `mail.everglow.social`. A subdomain, because
   the mail of `everglow.social` itself is Google's. Leave click tracking
   off: it would rewrite the links to choose a password.
2. Add the records Resend shows to the DNS, each under `mail`, such as
   `send.mail` and `resend._domainkey.mail`. Don't change the MX and SPF
   records of `everglow.social`: they are Google's.
3. When the domain is verified, make one API key per tenant, with sending
   access to that domain only.
4. Put the key in the gitignored tfvars of that tenant and in the team's
   password manager. Resend shows it once. Terraform also keeps it in the
   state (see [State](#state)).
5. Plan. It should add one `auth0_email_provider` and five
   `auth0_email_template`, and destroy nothing. Apply, then send yourself a
   test from Branding → Email Provider in Auth0.

Resend's free plan sends
[100 emails a day](https://resend.com/docs/knowledge-base/account-quotas-and-limits)
for all tenants together. An email over the limit is not sent later.

To change a key, make a new one, put it in the tfvars, apply, and delete the
old one in Resend.

### Go back to Auth0's emails

Terraform deletes an email text by turning that email off in Auth0, so a plan
without the key stops with "Instance cannot be destroyed". If you didn't mean
to remove the key, your tfvars file is missing it. If you did, first
[turn off the code at sign-up](#turn-it-off) in an apply of its own: in one
apply, Terraform removes the email service before it turns the code off. Then
let Terraform forget the texts, which changes nothing in Auth0:

```sh
terraform state rm 'module.tenant.auth0_email_template.this'
```

Then take `resend_api_key` out of the tfvars, plan and apply. The plan should
destroy `auth0_email_provider.resend[0]` and nothing else.

## Email code at sign-up

With `signup_email_code = true` in a tenant's tfvars, someone who signs up
with a password types their email, gets a code, enters it and then chooses a
password. Auth0 makes the account
[only after the right code](https://support.auth0.com/center/s/article/Verify-email-address-before-signup-completes).
"Forgot password?" sends a code instead of a link, because Auth0 has one
setting for both. Auth0 describes this for new sign-ups only, so existing
accounts, and sign-in with Apple and Google, should stay as they are; the
list below checks that. It is off by default, and staging and production
refuse it without the [email service](#emails).

This is Auth0's "Flexible Identifiers". Auth0
[warns](https://auth0.com/docs/authenticate/database-connections/flexible-identifiers-and-attributes)
that it can break things and should be tested first, so turn it on on dev
before staging, and on staging before production.

### Turn it on

1. In Auth0, open Authentication → Database → Username-Password-Authentication
   and note every setting that isn't in `modules/tenant/main.tf`, such as
   MFA. Auth0 replaces all of a connection's options at once. What isn't in
   Terraform is lost, and **the plan doesn't show it**.
2. Set `signup_email_code = true` and plan. The connection must say **will be
   updated in-place**, with one added `attributes` block. Stop if it says
   "must be replaced" or "will be destroyed": Auth0 deletes a connection's
   users with it. Terraform refuses that too (`prevent_destroy`), so never take
   that line out to make a plan pass.
3. Apply, then try it:
   - sign up with the right code, a wrong one, one older than 15 minutes, and
     "Resend"; close the page halfway and start again
   - sign up with an email that already has an account
   - sign in to an account from before, one with a confirmed email and one
     without, and choose a new password through "Forgot password?"
   - change the password in the app's settings, and delete an account
   - sign in with Apple and with Google

### Turn it off

Take `signup_email_code` out of the tfvars, plan and apply. The plan should
update the connection in place and remove only the `attributes` block. That is
[Auth0's own way back](https://auth0.com/docs/authenticate/database-connections/activate-and-configure-attributes-for-flexible-identifiers).
Accounts made with a code stay. The emails have links again.

The tfvars files aren't in git. A plan that removes `attributes` when you
didn't mean to turn the code off means that your file is an old one.
