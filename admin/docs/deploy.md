# Deploying the dashboard

How to put this dashboard on [Vercel](https://vercel.com/docs) with the issue tracker's database on [Neon](https://neon.com/docs). Follow the parts in order. Each step ends with how to see that it worked. The menus and prices were checked in December 2026; if one has moved, the linked page says where.

**This repository is public.** Never put a value from this guide in a file, an issue or a pull request here. Keep them in a password manager. The addresses below are examples:

| In this guide               | Yours                                                                                              |
| --------------------------- | -------------------------------------------------------------------------------------------------- |
| `https://admin.example.com` | Where the dashboard will be. Choose it now: Auth0, Vercel and the dashboard must all have the same |
| `https://api.example.com`   | The Everglow API                                                                                   |

## 1. What must be ready first

**An online Everglow API.** The dashboard has no data of its own besides the tracker, so it needs one from the start. The API, the Auth0 tenant and the audience must belong together: all staging, or all production.

1. **It has the admin routes.** Run this:

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' https://api.example.com/api/v2/admin/me
   ```

   _It worked if_ it prints `401`: the route is there and wants a sign-in. `404` means the address is wrong or the API is too old.

2. **It is new enough.** The API must run the commit that last changed its spec, or a later one. This prints it: `git log -1 --format=%H origin/main -- :/api/openapi/openapi.json`. Find the commit of the API that was deployed last, in the newest green run of its deploy workflow under Actions. Then open `https://github.com/Bitstachio/everglow/compare/<printed commit>...<deployed commit>`.

   _It worked if_ GitHub says that the second one is ahead or that they are identical, and nothing about "behind".

3. **At least one account has a staff role.** That person signs in to the phone app **with Google** once, which makes the account. Then give it the role in the API's database, as Everglow's `api/docs/moderation-runbook.md` describes under "Before anything: who is a moderator". An account with an email address and a password is a different one, even with the same address. Signing in to the dashboard never makes an account.

   _It worked if_ the runbook's check says that the account signs in with Google.

4. **2-Step Verification is on** for every staff Google account ([how](https://support.google.com/accounts/answer/185839)). It is the only second factor there is.

One setting on the API, `AUTH0_ADMIN_CLIENT_ID`, comes in part 2, because its value doesn't exist yet.

## 2. Auth0

In the same tenant as the API. Terraform makes [an application of its own](https://auth0.com/docs/get-started/auth0-overview/create-applications/regular-web-apps) for the dashboard, never the phone app's. Don't change it in Auth0: the next `terraform apply` puts it back.

1. **Get Google keys for this tenant**, if it has none yet. In the [Google Cloud console](https://console.cloud.google.com/auth/clients), make an OAuth client of the type Web application. Its authorized redirect URI is `https://<the tenant's domain>/login/callback`. [Auth0's guide](https://auth0.com/docs/authenticate/identity-providers/social-identity-providers/google) has the details. If Authentication → Social → Google already shows a Client ID, use those keys, or the phone app's sign-in changes too.
2. **Fill in the tenant's tfvars** in `infra/auth0/environments/`. Git ignores that file:

   | Setting                | Value                                              |
   | ---------------------- | -------------------------------------------------- |
   | `admin_dashboard_url`  | `https://admin.example.com`, with nothing after it |
   | `google_client_id`     | From step 1                                        |
   | `google_client_secret` | From step 1                                        |

3. **Plan and apply** as [infra/auth0/README.md](../../infra/auth0/README.md#plan-and-apply) describes. If the tenant has a Google connection that Terraform doesn't manage yet, [import it first](../../infra/auth0/README.md#import-an-existing-tenant).

   _It worked if_ `terraform output admin_dashboard_client_id` prints an id.

4. **Tell the API about the dashboard.** Set `AUTH0_ADMIN_CLIENT_ID` on the API to that id, and deploy the API. From then on the admin routes take only the dashboard's sign-ins.

_It worked if_ Authentication → Social → Google → **Try Connection** signs you in, and the API still answers `401` as in part 1.

## 3. Neon

The dashboard also runs without this. It then has no Work section, and you can come back later.

1. **Create a project** in the [Neon Console](https://console.neon.tech): Postgres **17**, on AWS, in the region nearest to the API and to Vercel's functions (part 4). For an API in N. Virginia, that is AWS US East (N. Virginia). [The region can't be changed later](https://neon.com/docs/introduction/regions). Make it here and not from Vercel's Storage tab, which adds settings under names that the dashboard doesn't read.

   _It worked if_ the project opens and shows a database, `neondb` unless you chose another name.

2. **Make a second user for the dashboard.** The one that came with the project owns everything and can delete every table. The dashboard needs only to read and write rows. Open the project's [SQL Editor](https://neon.com/docs/get-started/query-with-neon-sql-editor), as the owner, and run this. Replace the temporary password with 20 mixed characters:

   ```sql
   CREATE ROLE dashboard NOLOGIN PASSWORD '<temporary password>';
   GRANT USAGE ON SCHEMA public TO dashboard;
   -- For every table that this user, the owner, makes from now on.
   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO dashboard;
   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE ON SEQUENCES TO dashboard;
   -- No query may run longer.
   ALTER ROLE dashboard SET statement_timeout = '10s';
   ```

   The editor keeps what you typed, so give the user a real password now: under Postgres database → **Roles**, choose [**Reset password**](https://neon.com/docs/manage/roles#reset-a-password) in the menu of `dashboard`. Then let it in:

   ```sql
   ALTER ROLE dashboard LOGIN;
   ```

   Run this **before** the first migration. Tables that already exist would need grants of their own.

   _It worked if_ `dashboard` is in the list of roles. Don't create it in the Console: Neon gives those users [the rights of an administrator](https://neon.com/docs/manage/roles#the-neonsuperuser-role).

3. **Copy two addresses** from the **Connect** button. In both, replace everything after the `?` with `sslmode=verify-full`. The one Neon suggests, `require`, [doesn't always check the server's certificate](https://neon.com/docs/connect/connect-securely), and the dashboard refuses to start with it.

   | For                       | Role        | Connection pooling                                      | Looks like                                                                    |
   | ------------------------- | ----------- | ------------------------------------------------------- | ----------------------------------------------------------------------------- |
   | The dashboard, in part 4  | `dashboard` | [On](https://neon.com/docs/connect/connection-pooling)  | `postgresql://dashboard:…@ep-…-pooler.….neon.tech/neondb?sslmode=verify-full` |
   | The migrations, in part 5 | The owner   | [Off](https://neon.com/docs/connect/connection-pooling) | `postgresql://…@ep-….….neon.tech/neondb?sslmode=verify-full`                  |

   The dashboard runs in several copies with up to 5 connections each, and the pooler lets them share. Prisma's migrations [don't work through it](https://www.prisma.io/docs/orm/v7/prisma-client/setup-and-configuration/databases-connections/pgbouncer).

   _It worked if_ only the first has `-pooler` in it.

4. **Arrange backups** before the team depends on the tracker. [What each plan keeps](https://neon.com/docs/introduction/plans):

   |                                | Free                              | Launch                      |
   | ------------------------------ | --------------------------------- | --------------------------- |
   | Go back to any moment          | In the last 6 hours, 1 GB at most | In the last 7 days at most  |
   | Copies you make by hand        | 1                                 | 100                         |
   | Copies every day by themselves | No                                | Yes, under Backup & Restore |

   So a mistake from yesterday can't be undone on Free. Choose one:
   - **Launch**, with a [daily schedule](https://neon.com/docs/guides/backup-restore#create-backup-schedules). The least work.
   - **Free, with a copy of your own every day**, made with [`pg_dump`](https://neon.com/docs/manage/backup-pg-dump) and the **direct** address. [Neon's guide](https://neon.com/docs/manage/backups-aws-s3-backup-part-1) runs it every night from GitHub Actions. Use a private repository for that, never this one: anyone can download the files that a public repository's workflow keeps.

   _It worked if_ you restored one copy next to the real database and saw your issues there. Do this once, after part 6. Neon's own copies restore into a new branch. One from `pg_dump` goes into a new, empty project, where you first make the `dashboard` user again (step 2).

## 4. Vercel

1. **Choose the plan.** Hobby is free, and its terms allow only ["personal or non-commercial use"](https://vercel.com/legal/terms). A dashboard for a product that is meant to earn money doesn't fit that, so take [Pro](https://vercel.com/docs/plans/pro-plan). Technically both work: the longest request here may take 60 seconds, and [both allow more](https://vercel.com/docs/functions/configuring-functions/duration).

2. **Import the repository.** [vercel.com/new](https://vercel.com/new) → this repository. When GitHub asks, give Vercel access to this one only. Set the framework to Next.js and **Root Directory** to `admin`. Leave the commands as they are. Don't press Deploy yet.

3. **Add the settings**, on that same screen or later under Settings → Environment Variables. Choose **Production** for each, and for none of them Preview or Development. "Secret" ones [can't be read again](https://vercel.com/docs/environment-variables/sensitive-environment-variables) after you save them, so keep them in the password manager too. Run the `terraform output` commands in `infra/auth0`, right after part 2.

   | Setting                        | Where the value comes from                                                                                                                         | Type       |
   | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
   | `EVERGLOW_API_URL`             | The API's address: `https://api.example.com`                                                                                                       | Config     |
   | `APP_BASE_URL`                 | `https://admin.example.com`, with nothing after it                                                                                                 | Config     |
   | `AUTH0_DOMAIN`                 | `terraform output -raw auth0_domain`. If the tenant has a custom domain, the one the API uses                                                      | Config     |
   | `AUTH0_CLIENT_ID`              | `terraform output -raw admin_dashboard_client_id`                                                                                                  | Config     |
   | `AUTH0_CLIENT_SECRET`          | `terraform output -raw admin_dashboard_client_secret`                                                                                              | **Secret** |
   | `AUTH0_AUDIENCE`               | `terraform output -raw api_identifier`                                                                                                             | Config     |
   | `AUTH0_SECRET`                 | Make a new one: `openssl rand -hex 32`. Not the one from your own machine                                                                          | **Secret** |
   | `WORK_DATABASE_URL`            | The address with `-pooler`, from part 3. Leave the setting out if there is no tracker yet                                                          | **Secret** |
   | `ENABLE_EXPERIMENTAL_COREPACK` | `1`. Only for the build: Vercel then uses [the pnpm version this repository names](https://vercel.com/docs/package-managers), and not an older one | Config     |

4. **Deploy.**

   _It worked if_ the build is green and its log shows pnpm 11 and Node.js 24, which comes from `package.json`. The build needs none of the settings, so a green one doesn't prove that they are right; step 7 does. If the install stops at `Cannot find matching keyid`, [Vercel explains it here](https://vercel.com/docs/errors/error-list#corepack-cannot-find-matching-keyid).

5. **Connect the domain.** Settings → [Domains](https://vercel.com/docs/domains/working-with-domains/add-a-domain) → Add Existing, and make the DNS record it shows. Without a domain of your own, use the `….vercel.app` name that this page lists for production.

   _It worked if_ the page shows the domain as valid.

6. **Change these project settings:**

   | Setting                                                                                                                                                                                         | Set it to                                                                                | Why                                                                                                                                                                                                            |
   | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | Functions → [Function Regions](https://vercel.com/docs/functions/configuring-functions/region)                                                                                                  | The one nearest to the API. For N. Virginia: `iad1`                                      | Every page asks the API, often several times                                                                                                                                                                   |
   | Deployment Protection                                                                                                                                                                           | [Standard Protection](https://vercel.com/docs/deployment-protection#standard-protection) | It covers every address except the production domain. With "All Deployments", Vercel stops AI agents before they reach us                                                                                      |
   | Environments → Production → Branch Tracking → [Auto-assign Custom Production Domains](https://vercel.com/docs/deployments/promoting-a-deployment#staging-and-promoting-a-production-deployment) | Off                                                                                      | A merge then builds a new version without showing it to anyone, so that you can migrate the database first (part 7)                                                                                            |
   | Build and Deployment → [Ignored Build Step](https://vercel.com/docs/project-configuration/project-settings#ignored-build-step)                                                                  | Only build production                                                                    | No previews. They would have no settings, and one with production's would let unreviewed code reach real accounts and issues. Sign-in only works on `APP_BASE_URL` anyway                                      |
   | Advanced → [Skew Protection](https://vercel.com/docs/skew-protection), on Pro only                                                                                                              | On, with a Maximum Age of 30 days                                                        | A page that is open during a deploy goes on with the version it came from. The 12 hours it starts with count from when a version was built, and ours are often older than that when the next one replaces them |
   | Security → Git Fork Protection                                                                                                                                                                  | On, as it is                                                                             | Anyone can open a pull request here                                                                                                                                                                            |

   **Vercel's own deployments are off:** `"deploymentEnabled": false` in [`vercel.json`](../vercel.json) stops Vercel from starting one for any push, `main` too. What is online stays online. [A workflow deploys staging](#staging-deploys-by-itself) instead. To turn them on again for `main` only, replace `false` with `{ "**": false, "main": true }`. The Ignored Build Step alone isn't enough: a build it cancels [still counts](https://vercel.com/docs/project-configuration/project-settings#ignored-build-step) towards [the daily limit](https://vercel.com/docs/limits), 100 on Hobby, and this repository can push more often than that in a day.

   Leave Attack Mode and other bot challenges under Firewall off, unless you are under attack: an AI agent can't pass one.

   Did you change the region? It counts from the next deployment. Redeploy: Deployments → … → [Redeploy](https://vercel.com/docs/deployments/managing-deployments#redeploy-a-project), then promote it (part 7).

7. **Open `https://admin.example.com`.**

   _It worked if_ you see "Sign In" with "Continue with Google". If every page is an error, a setting is missing or wrong. The project's Logs name it: `Missing or invalid environment variables: …`. Correct it and redeploy, because [a change counts only for new deployments](https://vercel.com/docs/environment-variables/managing-environment-variables).

## 5. The first migration

The database is still empty, so Issues says "This Page Didn’t Load". The migrations make the tables. They run from your own machine, not on Vercel, so the owner's password is never stored there.

In a clone of this repository, on the commit that was deployed:

```bash
git switch main && git pull
cd admin
pnpm install

# Paste the direct address, without -pooler, and press Enter. It isn't shown, and isn't kept in your shell's history.
read -rs WORK_DATABASE_URL && export WORK_DATABASE_URL

pnpm prisma migrate status   # which database this is, and what is missing
pnpm db:migrate

unset WORK_DATABASE_URL
```

Read the host name that `migrate status` prints before you go on. An address you paste here wins over the one in `.env.local`; without one, you would migrate the database on your own machine.

_It worked if_ it ends with "All migrations have been successfully applied", and Neon's **Tables** page shows `Issue`, `Member` and the others.

If a migration stops with "Some rows break the new rules", it has changed nothing and lists the rows. Put them right, then run `pnpm prisma migrate resolve --rolled-back <the migration's name>` and `pnpm db:migrate` again.

Never run `pnpm db:seed` for this database. It fills a tracker with made-up issues, and refuses any address but your own machine's.

## 6. After the first deploy

Go through all of these on `https://admin.example.com`:

- [ ] **Sign in** with the Google account that has the role. You see Overview.
- [ ] **Sign in with a Google account without a role**, in a private window. You see "You Don’t Have Access".
- [ ] **A page with numbers**, such as Growth, shows numbers or says that there are none yet.
- [ ] **Reports** opens, and so does one report, if there is any. Decide nothing: these are real people. That you opened it is recorded.
- [ ] **Issues** opens. Make an issue, change its status, and cancel it.
- [ ] **Issues after a quiet time.** Leave everything alone for ten minutes, so that Vercel pauses the server and the database goes to sleep. Then Issues opens at the first try.
- [ ] **One agent key.** Agents → Connect Agent, and follow the steps there. Ask the agent to find the issue you made. Then revoke the key, and see that it is refused.
- [ ] **Agents reach us and not Vercel.** This prints a line with `Bearer error="invalid_token"`:

  ```bash
  curl -s -i -X POST https://admin.example.com/mcp | grep -i www-authenticate
  ```

- [ ] **Another address of the same deployment**, from its page on Vercel, asks for a Vercel login.
- [ ] **A backup** was restored once (part 3).

When something doesn't work:

| What you see                                    | Most likely                                                                                                                                    |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth0 says "Callback URL mismatch"              | The callback address in Auth0 isn't exactly `<APP_BASE_URL>/auth/callback`                                                                     |
| "Sign-in didn’t finish"                         | Wrong client secret or audience, or part 2 wasn't applied to this tenant                                                                       |
| "Your session ended" right after every sign-in  | The API refuses the dashboard's token: `AUTH0_ADMIN_CLIENT_ID` isn't set there or isn't this Client ID, or the audience or tenant is another's |
| "You Don’t Have Access" for someone with a role | The role is on their password account and not on the Google one                                                                                |
| "This Page Didn’t Load" on Issues only          | The migrations of part 5 didn’t run, or a new one is missing                                                                                   |
| "This Page Didn’t Load" everywhere              | The API doesn't answer, or is older than the dashboard's API client                                                                            |
| "The Issue Tracker Can’t Be Reached"            | The database address or password. If Try Again helps, the database took more than 5 seconds to wake up                                         |
| No Work section                                 | `WORK_DATABASE_URL` isn't set, or no new deployment since                                                                                      |

## 7. From then on

### Staging deploys by itself

A merge to `main` that changes `admin/`, other than its docs, starts [**Deploy: dashboard to staging**](../../.github/workflows/deploy-admin-staging.yml). It deploys to staging's own Vercel project, and then checks that the sign-in page shows. Other merges start nothing, so they don't count towards Vercel's daily limit.

**Once, to set it up:** staging needs a Vercel project of its own, made as in part 4, with these differences:

- **Auto-assign Custom Production Domains** stays on, so a new version goes online without a click.
- **Disconnect the repository** under Settings → Git. The workflow doesn't need it, and a branch without `admin/vercel.json`, such as `pr-assets`, would still start deployments.

Then add four secrets to the `admin-staging` environment of this repository (Settings → Environments). Only a job on `main` can read them:

| Secret              | What it is                                                                                                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VERCEL_TOKEN`      | A [Vercel token](https://vercel.com/docs/accounts/access-tokens) for this one project, with an expiry date. Put the date in your calendar: deploys fail after it |
| `VERCEL_ORG_ID`     | The Team ID, in the team's Settings → General                                                                                                                    |
| `VERCEL_PROJECT_ID` | The Project ID, in the project's Settings → General                                                                                                              |
| `APP_BASE_URL`      | Staging's address, the same as in the project's own settings                                                                                                     |

The settings of part 4, step 3 stay in Vercel.

_It worked if_ a run started by hand is green: `gh workflow run deploy-admin-staging.yml`.

**The workflow runs no migrations.** When `prisma/migrations/` has something new and staging has a tracker, run part 5 for staging's database before you merge.

### Every later deploy

This is for production. While Vercel's own deployments are off (part 4, step 6), a merge builds nothing there: turn them on for `main` first.

A merge to `main` then builds a new version and leaves the old one online. So:

1. **If `lib/api/generated/` changed,** check that the API is new enough (part 1, step 2). Deploy the API first.
2. **If `prisma/migrations/` has something new,** run part 5 again. `migrate status` tells you. Do it before the next step: new code may need the new tables. The old version keeps running on the new tables until every page that came from it is reloaded, so a migration may add things, but may only remove what no version of the last 30 days still uses.
3. **Promote.** On Vercel: Deployments → the newest one for Production → … → [**Promote**](https://vercel.com/docs/deployments/promoting-a-deployment).

4. **If this version closes a security hole,** stop the ones before it, or open pages go on using them: Deployments → the new one → … → [**Skew Protection Threshold**](https://vercel.com/docs/skew-protection#custom-skew-protection-threshold) → Set.

_It worked if_ the new deployment is marked **Current** and the dashboard opens. You can't try it before: signing in always leads to `APP_BASE_URL`, which still shows the old version.

**Pages that are open meanwhile** keep working with their own version until they are reloaded. Without Skew Protection, or once that version is older than its Maximum Age, a change from such a page is refused: it says that nothing was saved and to reload. What someone was writing in the tracker is still there afterwards.

### Going back to an earlier version

Deployments → … → [**Instant Rollback**](https://vercel.com/docs/instant-rollback). It takes seconds. On Hobby you can go back one version, on Pro to any that was online before. Know this:

- **It brings back the old settings too,** as they were when that version was built. After you replaced a leaked secret, going back means going back to the leaked one.
- **Pages that are open stay on the version you left.** If it does harm, [delete that deployment](https://vercel.com/docs/deployments/managing-deployments#delete-a-deployment).
- **The database doesn't go back.** The older version runs on the newer tables.
- **Promoting a version afterwards switches "Auto-assign Custom Production Domains" on again.** Switch it off (part 4, step 6).

### A new `AUTH0_SECRET`

When it may have leaked. Make one with `openssl rand -hex 32`, replace the setting, redeploy and promote. This **signs everyone out and ends every AI agent's key**, so each agent has to be connected again. Issues and everything else stay.

The others: a new `AUTH0_CLIENT_SECRET` comes from [Rotate](https://auth0.com/docs/get-started/applications/rotate-client-secret) in Auth0, and a new database password from Reset password in Neon. Nobody can sign in, or use the tracker, until the new value is deployed. Afterwards **delete the older deployments** on Vercel. They still have the old value, and with Skew Protection anyone can ask for one of them by its ID: a sign-in or an agent key made with the leaked secret would go on working there.

### Someone leaves the team

On the same day:

1. **Take away their role** in the API's database, as in Everglow's runbook. The dashboard refuses them from their next click.
2. **Revoke their agents** on the Agents page. Otherwise these can go on for up to 72 hours.
3. **Remove them** from Vercel, Neon, Auth0 and GitHub, wherever they had access.
4. **If they knew a secret** from part 4, or the owner's database password, replace it as above.

### What is different when it runs there

- **Vercel runs several copies and stops idle ones.** The limits for AI agents that count per minute are kept in each copy's memory, so they are approximate. The limit of 60 changes an hour is exact.
- **It needs no `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`.** Next.js asks for one [when several servers run builds of their own](https://nextjs.org/docs/app/guides/self-hosting#server-functions-encryption-key). Here every copy runs the same build, which has its key inside, and Skew Protection looks after the pages of older ones.
- **The database sleeps after 5 minutes without use.** The first page after that takes a little longer. On Free this can't be switched off, and it saves hours, so don't point an uptime check at a tracker page.
- **The project's Logs hold page addresses,** and with them ids and what people typed into a search. Anyone with access to the Vercel project can read these, so keep that list as short as the list of moderators. They go away after an hour on Hobby and [a day on Pro](https://vercel.com/docs/logs/runtime#limits). Don't send them on to another service.

### What costs money

Prices of December 2026, without tax:

| What                                                    | Cost                                                                                                                                                                | To keep it in check                                                                                                               |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| [Vercel Pro](https://vercel.com/docs/plans/pro-plan)    | $20 a month with one person who can deploy, and $20 of use included. $20 more for each further one; people who only look are free                                   | A budget under [Spend Management](https://vercel.com/docs/spend-management). It can also stop the site when the budget is used up |
| [Neon Free](https://neon.com/docs/introduction/plans)   | Nothing. 100 compute hours a month, which is 400 hours awake at the smallest size, and 1 GB. When the hours are used up, the tracker is down until next month       | The usage on the project's page                                                                                                   |
| [Neon Launch](https://neon.com/docs/introduction/plans) | By use, with no minimum: $0.106 for a compute hour and $0.35 a month for a GB, and copies on top. Awake 8 hours on 22 days at the smallest size is about $5 a month | A [spending limit](https://neon.com/docs/introduction/spending-limits)                                                            |
| Auth0                                                   | Nothing extra: it is another application in the tenant you have                                                                                                     |                                                                                                                                   |
| A domain                                                | What your registrar asks. An address under a domain you already have costs nothing                                                                                  |                                                                                                                                   |
