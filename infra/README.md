# Infrastructure

Terraform for the shared AWS account that holds dev, staging, and production:
each environment's photos bucket and its privacy controls, the image
processors, the API's alerts, and the GitHub Actions identity that can deploy
the API to staging and production. What each file holds is in its header
comment; why is in [docs/photo-privacy.md](../docs/photo-privacy.md) and
[api/docs/alerting.md](../api/docs/alerting.md). [github-actions.tf](github-actions.tf)
is the Actions identity.

Auth0 tenant settings are a separate Terraform root in
[`auth0/`](auth0/README.md). They share this state bucket and nothing else.

Each environment's photo storage is one instance of
[modules/photo-storage](modules/photo-storage): the bucket and its policy, the
photos KMS key, the image processor and its queue, and the alert on reads by
people. The instances are in [photos.tf](photos.tf): `everglow-photos-dev`,
which every developer's database shares and the dev IAM user reads, and
`everglow-photos-staging`, which only the staging API reads and which expires
every object after 30 days, and `everglow-photos-production`, which only the
production API reads and which keeps objects until the API deletes them.
The hosted API signs in as an IAM user per environment (`everglow-api-staging`
and `everglow-api-production`); staging's bucket also trusts the Copilot
service's task role until staging leaves Copilot. What they share (the trail, the
alert topic, the alert on changes to the controls) is in
[photo-privacy.tf](photo-privacy.tf), which lists every instance in
`local.photo_storage`. [moved.tf](moved.tf) records where resources used to
live in the state, so a refactor moves them instead of recreating them.

## State

There is one copy of the state, in S3: `s3://everglow-terraform-state/dev/terraform.tfstate`
(the bucket is defined in [terraform-state.tf](terraform-state.tf)). Terraform
locks it with a lock file beside it while anyone plans or applies, so two
applies can't overlap, and versioning keeps every earlier state for 90 days.

Nobody keeps a `terraform.tfstate` on their laptop. An old local one, including
one left in `api/infra/` from before Terraform moved here, is out of date: don't
apply from it, and don't copy it into this folder.

## Access

You need an IAM user in the account with rights to the resources you change,
plus the `everglow-terraform-state` policy (read and write the state and its
lock). The account owner attaches it in IAM → Users → Add permissions. A plan
also needs `tag:GetResources`, which finds the API's load balancer and ECS
service for their alarms.

## GitHub Actions deploy identity

[github-actions.tf](github-actions.tf) lets a job in the `api-staging` GitHub
Environment deploy the API without an access key. After `terraform apply`,
put these on that environment (repository variables, not secrets):

| Name | Value |
| --- | --- |
| `AWS_ROLE_ARN` | output `github_actions_api_staging_role_arn` |
| `AWS_REGION` | `us-east-1` |

The job in [`.github/workflows/deploy-api-staging.yml`](../.github/workflows/deploy-api-staging.yml)
assumes `AWS_ROLE_ARN` with GitHub's OIDC token and stays there.
`role-skip-session-tagging: true` is required: this role's trust allows
`sts:AssumeRoleWithWebIdentity` only. Copilot then assumes
`everglow-staging-EnvManagerRole` itself. Do not assume that role in the
workflow first. Copilot always calls `sts:AssumeRole` on it from the current
credentials, and a role cannot assume itself.

`AWS_ENV_MANAGER_ROLE_ARN` is unused. Leave it or delete it; the workflow
does not read it.

The GitHub Environment and its branch rule are not in this Terraform.

[github-actions.tf](github-actions.tf) also creates `github-actions-api-production`
once `everglow-production-EnvManagerRole` exists. After that apply, put these
on the `api-production` environment:

| Name | Value |
| --- | --- |
| `AWS_ROLE_ARN` | output `github_actions_api_production_role_arn` |
| `AWS_REGION` | `us-east-1` |

The production job stays on that role. Copilot then assumes
`everglow-production-EnvManagerRole` itself.

## Plan and apply

```sh
cd infra
cp terraform.tfvars.example terraform.tfvars   # once; set alert_emails, keep it out of git
(cd ../functions/image-processor && pnpm install --frozen-lockfile && pnpm build)
export AWS_PROFILE=<your profile>
terraform init     # once, and again after the provider or backend changes
terraform plan
terraform apply
```

- Apply from an up-to-date `main`. An apply from an old branch can remove what
  a newer one added, and `aws_s3_bucket_notification` replaces the bucket's
  whole notification configuration.
- Read the plan before applying. Anything it would destroy or replace that you
  didn't mean to change is a reason to stop and ask.
- Say in the team channel when you apply, and what changed.
- Staging's bucket trusts the Copilot service's task role, which Terraform
  looks up by name. Apply again if the service is ever deleted and recreated.
  Before deleting it for good, remove that lookup from
  [photos.tf](photos.tf), or every plan stops with an error.
- The production deploy role and alarms wait until the matching Copilot
  environment or service exists. A plan before that still succeeds; it just
  skips them.

## The hosted API's access keys

Terraform creates the two users but not their keys, because the state would
hold the secrets. After the apply, create one in IAM → Users → the user →
Security credentials, and paste it into that environment's service on Render as
`AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. Keep it nowhere else.

Replace each key every 90 days: create a second key, change Render, and check
that uploads and photos work. Wait an hour, because links already handed out are
signed with the old key and last up to that long. Then deactivate the old key
and delete it.

If a key may have leaked, deactivate it at once and don't wait: photos fail until
Render has the new key, which is better than leaving them open.

Creating, deactivating or reactivating a key sends an alert, so tell the team
first.

## If a lock is stuck

A plan or apply that was killed can leave `dev/terraform.tfstate.tflock`
behind, and every later run then waits for it. Make sure nobody is running
Terraform, then `terraform force-unlock <lock id>` with the id from the error.

## Rolling back the state

Every apply writes a new version of the state object. To go back to an
earlier one, find it with
`aws s3api list-object-versions --bucket everglow-terraform-state --prefix dev/terraform.tfstate`
and restore it by copying that version over the current one. This changes
only Terraform's record, not AWS; plan afterwards to see the difference.
