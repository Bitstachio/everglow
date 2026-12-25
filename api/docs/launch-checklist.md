# Launch checklist

For whoever runs the deploys. It says what is waiting, in which order to do it, how to see that each step worked, and what to do when it didn't. Tick the boxes in a pull request as you go, and delete this page once production is live.

How a deploy works is in [deployment.md](./deployment.md). Facts marked **today** were checked on 2026-12-24. **Check this** marks what can only be seen in the AWS, Neon or Auth0 consoles.

## 1. Where things stand today

- **Staging runs code from December 19** (`589d9804`), the last deploy that worked. The runs after it failed for two reasons:
  - Until December 20 the database couldn't be reached (`P1001`), because Neon's monthly compute hours ran out. **It answers again.**
  - On December 23 the migrations worked, but the new version couldn't start: it isn't allowed to read `APPLE_SIWA_CLIENT_ID`. That secret is missing, or wasn't made with `copilot secret init`. **This is what blocks staging now.**
- **The staging workflow is switched off** in GitHub, so merging to `main` deploys nothing.
- **There is no production yet.** Section 3 lists what it needs.

| On `main`, but not running anywhere                                                      | Goes live with          |
| ---------------------------------------------------------------------------------------- | ----------------------- |
| Every API change since December 19, and the last three of its database migrations        | The next staging deploy |
| The image worker that can read iPhone (HEIC) photos (#713), and its larger memory (#734) | `terraform apply`       |
| Alarms on the API's copies, the load balancer and the two gallery notice jobs (#692)     | `terraform apply`       |
| Staging's own Auth0 tenant (#789), see 2.1                                               | The next staging deploy |
| The stricter email check in the waitlist worker (#651)                                   | A Cloudflare deploy     |

**Check this:** `terraform plan` shows whether older infrastructure changes are waiting too.

## 2. Staging, in this order

Deploy the API **before** `terraform apply`. The new alarm on the closing reminder expects a run every 15 minutes, and the version on staging today runs that job once an hour, so it would raise false alarms.

### 2.1 Before the deploy

- [ ] **The database answers.** In the Neon console, open the staging project's SQL Editor and run `SELECT 1;`.
  - If it doesn't: look at the compute hours under Billing. They come back with the next billing period or a paid plan.
- [ ] **The six new secrets exist in staging.** The manifest lists them since [#771](https://github.com/Bitstachio/everglow/pull/771), so they have to be there before the next deploy. The "Secrets" section of `deployment.md` says what each one is and how to create it. This lists the names, without the values:

  ```sh
  aws ssm get-parameters-by-path --path /copilot/everglow/staging/secrets \
    --query 'Parameters[].Name'
  ```

  - It worked if you see `DATABASE_URL`, two `AUTH0_MANAGEMENT_…` and four `APPLE_SIWA_…` names.
  - If one is missing, the new copy can't start and ECS keeps the old one running. Create it and deploy again.
  - Create them with `copilot secret init`. It adds the tags without which the API may not read them.
  - The two `AUTH0_MANAGEMENT_…` values have to come from staging's own tenant.

- [ ] **The Auth0 management app has its scopes**: `delete:users`, `read:users`, `read:user_idp_tokens` and `create:user_tickets`. The Auth0 and Apple settings are in [authentication.md §10.4](../../docs/authentication.md#104-tenant-and-portal-setup-outside-this-repository).

- [ ] **Staging's Auth0 tenant is ready.** This deploy moves the API from the development tenant to `everglow-staging` ([#789](https://github.com/Bitstachio/everglow/pull/789)). From then on it refuses sign-ins from the old one, and people sign up again.
  - [`infra/auth0`](../../infra/auth0/README.md) is applied to it, with the callback addresses of the new app id, `social.everglow.app`. Without them, a new build can't sign in.
  - If Terraform refuses you access to its state there, `everglow-terraform-state` in AWS isn't up to date yet. Someone with AWS admin access applies only that policy first, from `infra/`: `terraform apply -target=aws_iam_policy.terraform_state`. The rest waits for 2.3.
  - The accounts for Mac smoke exist there.

### 2.2 Deploy the API

- [ ] **Switch the workflow on and run it.** Runs missed while it was off don't start by themselves.

  ```sh
  gh workflow enable deploy-api-staging.yml
  gh workflow run deploy-api-staging.yml --ref main
  gh run watch
  ```

- [ ] **Watch the "Apply database migrations" step.** It applies three migrations, or more if others were merged since. The version running now works with the new tables, so there is no need to stop it.

  | You see                                          | Do this                                                                                                                                                                    |
  | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `P1001` five times                               | The database can't be reached. Nothing was deployed. Go back to 2.1.                                                                                                       |
  | An error in a migration with `index` in its name | Some of them build or drop an index without blocking the table, and can stop halfway. The comment at the top of that `migration.sql` says how to clean up. Then run again. |
  | `P3009`                                          | An earlier migration failed, and the message names it. Look that one up in this table.                                                                                     |
  | An error in any other migration                  | Stop and ask. Don't mark it as applied, and don't edit the tables by hand.                                                                                                 |

- [ ] **The API answers**, and the run is green:

  ```sh
  curl -fsS https://api-staging.everglow.social/api/v2
  ```

  - If the "Deploy the API" step fails, open the service in the ECS console. The stopped tasks say why, most often a missing secret.

- [ ] **Change the sign-in values right away**, because the API now takes sign-ins only from staging's own tenant: the `EXPO_PUBLIC_AUTH0_…` secrets in GitHub, and `E2E_EMAIL` and `E2E_PASSWORD` if they differ. Phone builds need the new values too.

### 2.3 Apply the infrastructure

- [ ] **Build the worker, then plan**, from an up-to-date `main`. Setup and access are in [infra/README.md](../../infra/README.md#plan-and-apply).

  ```sh
  (cd functions/image-processor && pnpm install --frozen-lockfile && pnpm build)
  cd infra
  export AWS_PROFILE=<your profile>
  terraform init
  terraform plan
  ```

- [ ] **Read the plan.** Expect changed image processors in dev and staging (new code, 1,769 MB) and new alarms. If it destroys or replaces something you didn't expect, or warns about `api_service_found` or `api_log_group_exists`, stop and find out why. Until production exists, the same two warnings with `production_` in front are normal, and so are new log searches and a dashboard for production.
- [ ] **Say in the team channel that you are applying**, then run `terraform apply`. Changing the worker's code sends a security alert email. That one is expected.
- [ ] **Alarm emails arrive.** Everyone in `alert_emails` clicks the AWS confirmation link once. Then force an alarm, and wait for the email:

  ```sh
  aws cloudwatch set-alarm-state --alarm-name everglow-staging-api-ticket-report-stale \
    --state-value ALARM --state-reason "Delivery test"
  ```

  - No email: look for an unconfirmed subscription under SNS → Topics → `everglow-security-alerts-dev`.
  - A heartbeat alarm can fire once right after it is created. It clears after the job's next run.

### 2.4 Make the missing iPhone photo copies

Only after 2.3, because the old worker can't read these photos. More in the [worker's README](../../functions/image-processor/README.md#copies-for-older-photos).

- [ ] **Count, try ten, then send the rest.** Do it for `staging`, then the same for `dev`, which developers share.

  ```sh
  cd functions/image-processor
  export AWS_PROFILE=<your profile> AWS_REGION=us-east-1
  pnpm backfill staging                     # counts, changes nothing
  pnpm backfill staging --send --limit 10
  pnpm backfill staging --send
  ```

- [ ] **Count again after a few minutes.** The number should fall to zero or nearly. What stays can't be decoded, and is logged as `photo.derivatives.undecodable`.
- [ ] **Tell the author of [#715](https://github.com/Bitstachio/everglow/pull/715) that it can go ahead.** It links the new copies, so the app stops downloading full iPhone photos for the grid. It has to be retargeted to `main` and taken out of draft first. Merging it deploys staging again.

### 2.5 Check it on real phones

- [ ] **Mac smoke passes.** It is our only automatic test of the real iPhone app: it signs in, opens the profile and uploads a photo, on staging. It has failed every night since it began on November 11. Do this after 2.2.
  1. Give the test accounts their profiles back, from `api/`. `DATABASE_URL` has to be staging's, and the `E2E_PROVIDER_SUB_1` to `_3` values are the accounts' ids in staging's Auth0 tenant:

     ```sh
     pnpm run seed:staging-e2e
     ```

     If it stops with `UserDetails_username_key`, the accounts from the old tenant still have the names. Rename them in Neon's SQL Editor and run it again:

     ```sql
     UPDATE "UserDetails" SET username = 'old.' || username
     WHERE username IN ('test.user_1', 'test.user_2', 'test.user_3');
     ```

  2. Run it, which takes about 40 minutes. How to read a failure is in [mac-smoke.md](../../mobile/docs/mac-smoke.md):

     ```sh
     gh workflow run macos-smoke.yml --ref main
     ```

Then use a new build of today's `main` on an iPhone and an Android phone, with `EXPO_PUBLIC_API_URL` and the `EXPO_PUBLIC_AUTH0_*` values of staging ([`mobile/.env.example`](../../mobile/.env.example)).

- [ ] Sign up, create an event, and join it from the second phone.
- [ ] Add an iPhone photo that has a location. It shows up on the other phone, and the copy saved from there has no location.
- [ ] Delete an account that signed up with an email. Signing in again starts a new account.
- [ ] Delete an account that signed in with Apple. On the iPhone, the app is gone from Settings → Apple ID → Sign in with Apple.
  - If a deletion is refused, the `user.account.deletion_unavailable` line in the API's logs names what is missing.

### 2.6 The waitlist worker

It doesn't depend on anything above. First-time setup is in the [landing README](../../landing/README.md#waitlist-resend--cloudflare-worker).

- [ ] **Deploy it**, signed in to the Cloudflare account that owns it:

  ```sh
  cd landing/workers/waitlist
  pnpm install --frozen-lockfile
  pnpm exec wrangler login
  pnpm run deploy
  ```

- [ ] **A mistyped address is refused**, at the URL Wrangler prints. This adds nobody to the list:

  ```sh
  curl -i -X POST <worker url> -H 'Content-Type: application/json' -d '{"email":"not-an-address"}'
  ```

  It should answer 400 with `invalid_email`.

## 3. Production

Nothing here exists yet, except an empty `api-production` environment in GitHub that already asks for a reviewer. The code side is on `main` (the manifest in #791, Terraform in #792), except the workflow, which is in review (#793).

### 3.1 Decide first

- [ ] **Its own AWS account, or the one we have?** #792 uses the one that dev and staging are in. [photo-privacy.md](../../docs/photo-privacy.md#dev-versus-production) plans a separate account for production (EV-37). Settle it before the first apply: moving later is hard.
- [x] **Its own Auth0 tenant.** Decided: it is `everglow-production` ([authentication.md §2.2](../../docs/authentication.md#22-whose-tokens-each-route-takes)).

### 3.2 Create, in this order

- [ ] **A Neon project** of its own, on a plan whose compute hours can't run out, with a restore window you are happy with. Don't copy staging's data into it.
- [ ] **The Auth0 tenant's settings**: apply [`infra/auth0`](../../infra/auth0/README.md) to `everglow-production`, with our own Google and Apple keys. The README has the steps.
- [ ] **A domain name for the API and its certificate** in AWS Certificate Manager. Staging's DNS is at Namecheap.
- [ ] **The Copilot environment**: put the certificate into its [manifest](../copilot/environments/production/manifest.yml), then [env init](https://aws.github.io/copilot-cli/docs/commands/env-init/) and [env deploy](https://aws.github.io/copilot-cli/docs/commands/env-deploy/).
- [ ] **The last values in the `production` block** of the [service manifest](../copilot/api/manifest.yml): `AUTH0_NATIVE_CLIENT_ID`, and `count`, `cpu` and `memory` from 3.3. All five optional jobs are `"false"` there, and stay so for now.
- [x] **A `production` line in the [bucket addon](../copilot/api/addons/photos-bucket-access.yml).**
- [ ] **All seven secrets**, with production's own values.
- [ ] **The deploy role**: `terraform apply` creates it once the Copilot environment exists. Then set `AWS_ROLE_ARN` and `AWS_REGION` on the `api-production` environment in GitHub ([infra/README.md](../../infra/README.md)).
- [ ] **The production workflow** (#793). Merge it once the steps above are done. Before that, every staging deploy asks for an approval that can only fail.
- [ ] **The first deploy.** Run the staging workflow as in 2.2. When it succeeds, production waits for an approval in GitHub: approve it. Don't deploy by hand with `copilot svc deploy`, because that skips the migrations and leaves an empty database. The deploy creates the API's role and log group, which the next steps look up.
- [ ] **Point the domain at it.** The first deploy creates production's load balancer. Add a CNAME for `api.everglow.social` to its address at Namecheap, then run the failed job again: its last check calls that name, so the first run ends red.
- [ ] **The bucket and image worker**: set `production_photos_enabled` to `true`, `terraform apply`, and leave it on. Photos work only after this apply.
- [ ] **The alarms** come with the same apply, once the service exists ([alerting.md](./alerting.md#applying)). Repeat the delivery test in 2.3 with production's alarm name.
- [ ] **Three moderators**, all in `alert_emails`: [moderation-runbook.md](./moderation-runbook.md). A moderator doesn't decide a case they have a part in, so with fewer a case can wait until someone else gets the role.
- [ ] **The dashboard's sign-in**, for each Auth0 tenant that gets one, staging's too. The steps are in [moderation-runbook.md](./moderation-runbook.md#setting-up-the-dashboards-sign-in). Its client id goes in two places:
  1. `admin_dashboard_client_id` in [`infra/auth0`](../../infra/auth0/README.md), **before** the next Auth0 apply. Without it, that apply switches Google off for the dashboard, and staff can't sign in.
  2. `AUTH0_ADMIN_CLIENT_ID` in the manifest, next to `AUTH0_NATIVE_CLIENT_ID`. Then deploy the API.
- [ ] **Push notifications**: the Apple and Android setup in [notifications.md §6](../../docs/notifications.md#6-setup-and-testing), then its test command.
- [ ] **Every check in 2.5 again**, with a build that points to production.

### 3.3 What differs from staging

| Setting                                                    | Staging                       | Production                                                                 |
| ---------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------- |
| `count`                                                    | 1                             | 2, so one can fail or restart unnoticed                                    |
| `cpu` / `memory`                                           | 256 / 512                     | 512 / 1024 to start with. A guess: nobody has load-tested it               |
| `http.alias`                                               | `api-staging.everglow.social` | Its own name                                                               |
| `AUTH0_DOMAIN`, `AUTH0_AUDIENCE`, `AUTH0_NATIVE_CLIENT_ID` | The `everglow-staging` tenant | The `everglow-production` tenant. The API can't start without the last one |
| `AUTH0_ADMIN_CLIENT_ID`                                    | Not in the manifest yet       | The id of its own dashboard application                                    |
| `AWS_S3_BUCKET`                                            | `everglow-photos-staging`     | Its own                                                                    |
| Photos deleted by age                                      | After 30 days                 | Never                                                                      |

HEIC photos need no backfill in production: it starts empty, with the new worker.

### 3.4 The five optional jobs

Each one deletes or changes data based on what the database says. So switch one on only where **that database, bucket and Auth0 tenant belong together** and nothing else uses them.

| Variable                              | What it does                                                     | Staging                                                                                         | Production |
| ------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------- |
| `GALLERY_CLOSE_ENABLED`               | Deletes the photos of galleries that have closed                 | On, to try it                                                                                   | On         |
| `MODERATION_EVIDENCE_JOB_ENABLED`     | Retries evidence copies, and deletes closed reports after a year | On, to try it                                                                                   | On         |
| `PHOTO_HASH_BACKFILL_ENABLED`         | Fingerprints photos that didn't get one at upload                | On, to try it                                                                                   | On         |
| `PHOTO_ORPHAN_RECONCILER_ENABLED`     | Deletes files no database row points to, daily at 03:00          | On, together with the evidence job                                                              | On, last   |
| `ACCOUNT_DELETION_RECONCILER_ENABLED` | Finishes account deletions that stopped halfway                  | On, to try it, but only after the deploy in 2.2: until then it shares its Auth0 tenant with dev | On         |

- [ ] **Try them in staging**, one at a time: set it to `"true"` in the manifest, deploy, set the same job to `true` in `api_jobs_enabled`, then `terraform apply`. In that order, because an alarm on a job that is off keeps firing.
- [ ] **Look for the job's `run_completed` line** in the logs. The names and times are in [alerting.md](./alerting.md#scheduler-heartbeats). If you see `run_failed`, switch it off again and read the error.
- [ ] **With `ACCOUNT_DELETION_RECONCILER_ENABLED` on in staging, delete a test account** with "Delete Account" and "Delete Their Photos Everywhere" in the staff dashboard, or with its route and `photos=DELETE`. The account and its photos should be gone, and the audit log should have one entry.
- [ ] **Then switch on all five in production before the first real user**, the same way, but with `production_api_jobs_enabled`. `api_jobs_enabled` is staging's. Until `ACCOUNT_DELETION_RECONCILER_ENABLED` is on, staff must not use "Delete Account": without it, a deletion that stops halfway stays that way until someone sends the same request again.

## 4. Before and after every deploy

**Before**

- [ ] CI is green on `main`, and staging runs the same commit without new alarms.
- [ ] The last nightly [Mac smoke](../../mobile/docs/mac-smoke.md) passed.
- [ ] Every secret the manifest lists exists in that environment.
- [ ] The API goes first. The staff dashboard follows right after it: its buttons send what the page showed, and the two have to agree on that. A new app version comes last, since it can use fields an older API refuses.
- [ ] You have read the new migrations. They run **before** the new code, so for a few minutes the old code uses the new tables.

**After**

- [ ] `GET /api/v2` answers. It doesn't check the database, so also open the app and load an event.
- [ ] No new alarm email in the next 30 minutes.

**Going back to the previous version**

Only the code goes back. The database keeps its new tables.

1. Check that the older code can run on the new tables. Look for `DROP` or `RENAME` in the migrations since then. If there is one that the older code needs, fix forward instead.
2. Going back to before December 21? Set every `ADMIN` to `MODERATOR` first ([moderation-runbook.md](./moderation-runbook.md#before-anything-who-is-a-moderator)).
3. Has a moderator used "Uphold", or deleted an account for someone? Then don't go back to before December 23 for "Uphold", or to before #880 for a deletion: the older code can't read that entry, and the audit log stops loading.
4. Does a report have the mark `TARGET_IS_MODERATOR`? Older code can't read it, nor a list with it. After going back to before December 23, run this once the older version is live:

   ```sql
   UPDATE "Report" SET "escalationReasons" = array_remove("escalationReasons", 'TARGET_IS_MODERATOR');
   ```

5. Revert the pull request on `main`, but **keep its migration files**. The workflow deploys the revert.
6. In a hurry, check out the last good commit and deploy it from `api/`. This runs no migrations:

   ```sh
   copilot svc deploy --app everglow --name api --env staging --tag "$(git rev-parse HEAD)"
   ```

   The next merge to `main` deploys `main` again, so revert there too.

**Restoring the database to an earlier time**

1. **First set `PHOTO_ORPHAN_RECONCILER_ENABLED` to `"false"` and deploy.** After a restore, newer photos have no row, so the job would delete their files. The bucket has no versioning: they can't be brought back.
2. Restore in the [Neon console](https://neon.com/docs/introduction/branch-restore). If the connection string changed, update `DATABASE_URL` and deploy.
3. Decide what happens to the photos and account deletions made since that time. Only then switch the job back on.

## 5. Not yours to decide

| Decision                                                                                                                                                 | Who                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Guests per event. Free allows 30, organizers included ([event-quotas.md](../../docs/event-quotas.md#free-decided))                                       | The founders                |
| Registering the app's id, `social.everglow.app`, with Apple and Google. Sign-in, push and the stores depend on it, so it comes first                     | The founders                |
| The legal name and address on the privacy policy and the terms, and the notes there still marked as pending (EV-62)                                      | The founders and the lawyer |
| The age ratings in the App Store and Google Play. They have to match the minimum age in our terms                                                        | The founders                |
| A data agreement with every provider the privacy policy names, and the privacy impact assessment that Quebec's law asks for                              | The founders and the lawyer |
| Who answers the addresses on our legal pages, such as `safety@` and `privacy@`, and the steps for each kind of request. Send a test mail to each address | The founders                |
| Registering with NCMEC for child-safety reports ([moderation-runbook.md](./moderation-runbook.md#child-safety-child_safety-pages-act-now))               | The owner                   |
