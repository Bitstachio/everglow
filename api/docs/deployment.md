# API deployment

How code on `main` reaches staging and production. Aimed at people joining the team.

## Why GitHub Environments

An older pattern is one long-lived branch per deploy target (`staging`, `production`, and so on). That forces you to merge or cherry-pick the same change across branches, and the branches drift. Staging and production stop meaning "the same commit at different gates" and start meaning "whatever happened to land on that branch."

We keep a single shipping line: `main`. **GitHub Environments** are the gates on that line, not separate histories. Each environment (`api-staging`, `api-production`) carries its own rules and deploy credentials:

- Staging can deploy without a human so `main` always has a live place to poke at.
- Production requires a reviewer in the Actions run, so a bad merge cannot walk straight into live traffic. It isn't deployed yet and has no deploy job.
- Each environment gets **its own secrets, with only the rights a deploy needs**. Only a job on `main` that names the environment can read them.

The running app does not read its config from GitHub. **Render holds the API's environment variables and secrets.** The GitHub Environment only holds what the deploy job needs.

### What the deploy job needs

Three secrets on the `api-staging` environment (repository Settings → Environments), not repository secrets:

| Secret                   | What it is                                                                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`           | Staging's Postgres, the same database the service on Render uses, for the migrations                                                                                             |
| `RENDER_DEPLOY_HOOK_URL` | The service's [deploy hook](https://render.com/docs/deploy-hooks), under Settings → Deploy Hook. It can only start a deploy of this one service                                  |
| `RENDER_API_KEY`         | A [Render API key](https://render.com/docs/api-keys) for the workspace with one permission, Deploys → Deployment information: Read. The job asks it whether the deploy has ended |

If one is missing, the job stops before it changes the database or the service. `.github/scripts/render-deploy.mjs` starts the deploy and waits for it.

## Secrets

`render/<environment>.yaml` lists the secrets the API gets, each with `sync: false`. Their values live in Render, one set per environment, and never in the repository. **Render asks for them once, when it creates the service. Set one that is added later in the dashboard before the first deploy that needs it.**

| Secret                                                         | What it is                                                                                     | Used for                                      |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `DATABASE_URL`                                                 | The environment's Postgres                                                                     | Everything                                    |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`                   | The access key of the IAM user `everglow-api-<env>` ([infra/README.md](../../infra/README.md)) | Storing and reading photos                    |
| `AUTH0_MANAGEMENT_CLIENT_ID`, `AUTH0_MANAGEMENT_CLIENT_SECRET` | The Auth0 machine-to-machine app, with the scopes in `.env.example`                            | Deleting an account, changing a password      |
| `APPLE_SIWA_TEAM_ID`, `APPLE_SIWA_KEY_ID`                      | The Apple team, and the id of its Sign in with Apple key                                       | Deleting an account that signed in with Apple |
| `APPLE_SIWA_CLIENT_ID`                                         | The Services ID in the "Client ID" field of Auth0's Apple connection, not the app's bundle id  | The same                                      |
| `APPLE_SIWA_PRIVATE_KEY`                                       | The contents of that key's `.p8` file, on one line with `\n` for each line break               | The same                                      |

To put the `.p8` file on one line, run `awk 'NF {printf "%s\\n", $0}' AuthKey_XXXXXXXXXX.p8`.

To change a secret, set it in the service's Environment page and deploy again: a running copy keeps the values it started with.

No Apple key yet? Enter `not-set` for the four Apple values. The API starts, and only the deletion of accounts that signed in with Apple is refused.

To check an environment, delete a test account that signed up with an email and one that signed in with Apple. If a deletion is refused, the `user.account.deletion_unavailable` log line names what is missing.

## Render

The API runs on Render. `render/staging.yaml` and `render/production.yaml` each describe one Render service, and each is a [Blueprint](https://render.com/docs/infrastructure-as-code) of its own, so production can be created later than staging.

To create a service:

1. **Migrate its database first.** Render deploys as soon as the service exists, and it runs no migrations.
2. **Create the Blueprint** in Render's dashboard from this repository, with `api/render/staging.yaml` or `api/render/production.yaml` as the Blueprint Path.
3. **Enter the values it asks for.** They are the secrets in the table above and the client ids. `AUTH0_ADMIN_CLIENT_ID` can't stay empty in production: the API doesn't start without it. Until there is a dashboard, `not-set` keeps everyone out of `/admin`.
4. **For production, set Auto Sync to No** in the Blueprint's settings. Otherwise a merge that changes the file can redeploy the service before its migrations have run.

Auto Sync is on for staging: a merged change to `render/staging.yaml` makes Render deploy by itself, without waiting for the migrations. So a PR that adds a migration doesn't also change that file.

To change a setting later, merge the change, and for production then use Manual Sync. A sync puts back anything the file sets that was changed in the dashboard. It never asks for a new `sync: false` value: set that one in the dashboard.

## The database may sleep

**Decided on 2026-12-27:** the database may sleep when nobody uses it, on staging and in production. Nothing keeps it awake on purpose: no check asks it more often than the quarter-hour jobs, which wake it anyway.

**Why.** Neon suspends an idle database after 5 minutes and wakes it at the next query, [within a few hundred milliseconds](https://neon.com/docs/introduction/scale-to-zero). The API waits up to 8 seconds for a connection (`DATABASE_CONNECT_TIMEOUT_MS`), and when loading a screen fails, the app tries twice more by itself. Asleep between the jobs, the database uses about 60 compute hours a month ($6.50 on Neon's Launch plan) plus real use. Always awake, it would be about 182 ($19). Both are calculated for the smallest size (0.25 CU at [$0.106 an hour](https://neon.com/docs/introduction/plans)), not measured.

**What we accept.**

- The first person after a quiet time waits a moment longer.
- The app doesn't repeat a save by itself. If waking ever took longer than 8 seconds, that person would see an error and have to tap again.
- An outage in a quiet hour is noticed within about 30 minutes, when the jobs that need the database have failed, not at once.

**When to look at it again.**

- Real use keeps the database awake for most of the day anyway. Then asking it every minute adds little.
- People report slow first loads or failed saves.
- An outage at night has to be known at once.

The switch for asking production's database every minute is in [`infra/new-relic/`](../../infra/new-relic/README.md#the-two-switches).

## Before you restore a database

First switch off the jobs that delete for good. They trust the database, and an older copy is wrong about everything that changed since. Set these to `false` in Render, for that environment, and wait until the API runs with them off:

| Setting | What an older copy can make the job delete |
| --- | --- |
| `PHOTO_ORPHAN_RECONCILER_ENABLED` | Photos the copy doesn't know |
| `PHOTO_PENDING_CLEANUP_ENABLED` (on unless set to `false`) | Photos whose upload the copy still calls unfinished |
| `GALLERY_CLOSE_ENABLED` | Photos of a gallery that has a later closing date by now |
| `MODERATION_EVIDENCE_JOB_ENABLED` | Evidence of a report that was put on hold since |
| `ACCOUNT_DELETION_RECONCILER_ENABLED` | Accounts and files from an old to-do list |

Don't merge a change to `render/*.yaml` meanwhile: a sync puts the old values back. Emails that a job is off or didn't run are expected.

**Switch them on again** once the newest data is back, or you have checked that nothing newer is missing: photos, closing dates, holds and account deletions. Turn on `PHOTO_ORPHAN_RECONCILER_ENABLED` last, when the database names every photo that should stay. Its safety stop ([alerting.md §3](./alerting.md#3-events-to-alert-on), `storage.orphan_reconcile.stopped`) is no replacement for switching it off: it doesn't catch a recent copy. With 30,000 files and a copy a few hours old, the job would delete up to 100 good files a day without stopping.

## What happens when you merge

1. A pull request lands on `main` (with API changes, or a manual workflow run).
2. The staging workflow watches `api/`, but it excludes the whole `api/docs/` tree and other markdown under `api/`, so a docs-only merge does not redeploy. The directory is excluded as well as `*.md` so images or other files under `api/docs/` do not trigger a deploy either.
3. When the change counts, GitHub Actions starts the staging deploy against `api-staging`.
4. Staging applies migrations, has Render deploy that commit, waits until it is live, and checks that the API answers. If the migrations can't be applied, for example because the database doesn't answer, the job tries five times in a little under a minute of waiting and then stops before it deploys: the version that was running stays up, and Render is not asked for anything. A deploy that fails on Render leaves the old version running too.

Render starts no deploy for a new commit by itself (`autoDeployTrigger: "off"`), because it runs no migrations. Only a change to `render/staging.yaml` does that ([Render](#render)). A deploy started by hand in its dashboard skips them as well.

A staging deploy from `main` that fails opens a GitHub issue labelled `staging-deploy`, with the run, the commit and the step that failed. A later failure adds a comment only when another step fails than last time, and the next deploy that works closes it. A cancelled run changes nothing.

## When an old app has to update

The API can say which app versions still work. An older app then shows one page, "Update Everglow", with a button to its store. Use it only when an old version would do harm or can't work any more.

Four settings, all optional: `IOS_MINIMUM_VERSION` and `ANDROID_MINIMUM_VERSION` (such as `1.2.0`), and `IOS_STORE_URL` and `ANDROID_STORE_URL`. Empty means no limit. The API doesn't start with a version written wrongly, or without its link.

The number is compared with `version` in `mobile/app.json`, not with the release name in Google Play. If `version` wasn't raised for the new build, the limit stops the newest app too.

1. **Wait for the store.** Raise a limit only once people in both Canada and the US can download that version, or they are locked out with nothing to install. With a staged rollout on Google Play, wait until it has reached everyone. Phones too old for the new version can't install it and stay locked out.
2. **Install the new version from the store** and open it.
3. **Set the version** for that phone system, and the first time the link to the app's own page in the store. They aren't in `render/*.yaml`, so add them in Render's dashboard.
4. **Check** `GET /api/v2/app/minimum-versions`, then open the new version again. If it asks to update, empty the setting.

The app asks at each start and each time someone returns to it. Without an answer it opens as usual, so a phone that is offline can still open an old version. To undo a limit, empty the setting: the page goes away at the next return.

## Behind Render's proxy

A deploy starts the new copy of the API next to the old one, moves traffic over once the new one answers `GET /api/v2`, and then asks the old one to stop (SIGTERM). Render kills it if it is still running 30 seconds later (`maxShutdownDelaySeconds`).

`configureServer` in `src/app.server.ts` handles the API's side:

- **Stopping.** The API starts no new scheduled job and takes no new connection, answers the requests it already has, lets running jobs and notification sends end, closes the database, and exits with code 0. After 25 seconds it gives up, logs `app.stop.timed_out` as an error and exits with code 1. Jobs are safe to cut: each one picks up what is left on its next run.
- **Idle connections.** The API keeps them open for 120 seconds, longer than [Render's 75](https://render.com/tutorials/when-deploys-go-wrong/runtime-errors), so a request never arrives on a connection the API is just closing.

Migrations run before the new copy starts, so for a few minutes the old code works with the new tables. Add columns and tables in one deploy, and remove or rename what the old code still uses in a later one.

**Prisma runs the statements of a migration one by one, not in one transaction.** When they have to succeed together, put `BEGIN;` and `COMMIT;` around the file. Otherwise one that fails leaves the ones before it in place, and the next try stops at those.

**Going back to a version from before a new enum value** needs one more step: the older code can't read a row that has the value, so every list with such a row in it fails. Change those rows just before the older version starts, and once more when it is live:

| Value                         | Since migration                             | Before going back                                                                                     |
| ----------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `ReportClosedReason.REPLACED` | `20261228120000_add_report_replaced_reason` | `UPDATE "Report" SET "closedReason" = NULL, "closedByRole" = NULL WHERE "closedReason" = 'REPLACED';` |

Both columns, because the table accepts only both or neither. The reports stay closed, with no recorded reason. The value itself can stay in the database.

A new `AdminAuditAction` has no such step: nobody can change an entry of the audit log, so until the newer version is back `GET /admin/audit-log` fails on every page that has one.

Work that no request waits for goes through `trackBackgroundWork` (`src/common/shutdown/background-work.ts`). `runScheduledJob` and the notification sender already do this. Close anything such work uses in `onApplicationShutdown`, after `backgroundWorkDone()`. `onModuleDestroy` is too early: it runs while requests are still being answered.

`GET /api/v2` says only that the process answers. It does not check the database on purpose: if it did, Render would restart every copy during a database outage. So `healthCheckPath` in `render/*.yaml` stays on it. Whether the database answers is `GET /api/v2/health/database`, for an uptime check from outside ([alerting.md](./alerting.md#the-database-asked-from-outside)).
