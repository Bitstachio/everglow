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

`copilot/api/manifest.yml` lists the secrets the API gets. Their values live in AWS Parameter Store, one set per environment, and never in the repository. **Create a secret in an environment before the first deploy that lists it.** Otherwise the new copy can't start, and ECS keeps the old one running.

| Secret                                                         | What it is                                                                                    | Used for                                      |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `DATABASE_URL`                                                 | The environment's Postgres                                                                    | Everything                                    |
| `AUTH0_MANAGEMENT_CLIENT_ID`, `AUTH0_MANAGEMENT_CLIENT_SECRET` | The Auth0 machine-to-machine app, with the scopes in `.env.example`                           | Deleting an account, changing a password      |
| `APPLE_SIWA_TEAM_ID`, `APPLE_SIWA_KEY_ID`                      | The Apple team, and the id of its Sign in with Apple key                                      | Deleting an account that signed in with Apple |
| `APPLE_SIWA_CLIENT_ID`                                         | The Services ID in the "Client ID" field of Auth0's Apple connection, not the app's bundle id | The same                                      |
| `APPLE_SIWA_PRIVATE_KEY`                                       | The contents of that key's `.p8` file, on one line with `\n` for each line break              | The same                                      |

From `api/`, with AWS credentials for the account. The first command asks for each value, so it doesn't end up in the shell's history:

```sh
for name in AUTH0_MANAGEMENT_CLIENT_ID AUTH0_MANAGEMENT_CLIENT_SECRET \
  APPLE_SIWA_TEAM_ID APPLE_SIWA_KEY_ID APPLE_SIWA_CLIENT_ID; do
  copilot secret init --app everglow --name "$name"
done
copilot secret init --app everglow --name APPLE_SIWA_PRIVATE_KEY \
  --values staging="$(awk 'NF {printf "%s\\n", $0}' AuthKey_XXXXXXXXXX.p8)"
```

Add `--overwrite` to change one, then deploy again: a running copy keeps the values it started with.

No Apple key yet? Enter `not-set` for the four Apple values. The API starts, and only the deletion of accounts that signed in with Apple is refused.

To check an environment, delete a test account that signed up with an email and one that signed in with Apple. If a deletion is refused, the `user.account.deletion_unavailable` log line names what is missing.

## Render

The API runs on Render. `render/staging.yaml` and `render/production.yaml` each describe one Render service, and each is a [Blueprint](https://render.com/docs/infrastructure-as-code) of its own, so production can be created later than staging.

To create a service:

1. **Migrate its database first.** Render deploys as soon as the service exists, and it runs no migrations.
2. **Create the Blueprint** in Render's dashboard from this repository, with `api/render/staging.yaml` or `api/render/production.yaml` as the Blueprint Path.
3. **Enter the values it asks for.** They are the secrets in the table above, the access key of the IAM user `everglow-api-<env>` ([infra/README.md](../../infra/README.md)), and the client ids. Enter `not-set` for an Apple value there is no key for yet. For `AUTH0_ADMIN_CLIENT_ID`, `not-set` keeps everyone out of `/admin`.
4. **Set Auto Sync to No** in the Blueprint's settings. Otherwise a merge that changes the file can redeploy the service before its migrations have run.

To change a setting later, merge the change and then use Manual Sync. A sync puts back anything the file sets that was changed in the dashboard. It never asks for a new `sync: false` value: set that one in the dashboard.

## What happens when you merge

1. A pull request lands on `main` (with API changes, or a manual workflow run).
2. The staging workflow watches `api/`, but it excludes the whole `api/docs/` tree and other markdown under `api/`, so a docs-only merge does not redeploy. The directory is excluded as well as `*.md` so images or other files under `api/docs/` do not trigger a deploy either.
3. When the change counts, GitHub Actions starts the staging deploy against `api-staging`.
4. Staging applies migrations, has Render deploy that commit, waits until it is live, and checks that the API answers. If the migrations can't be applied, for example because the database doesn't answer, the job tries five times in a little under a minute of waiting and then stops before it deploys: the version that was running stays up, and Render is not asked for anything. A deploy that fails on Render leaves the old version running too.

Render starts no deploy by itself (`autoDeployTrigger: "off"`), because it runs no migrations. One started by hand in its dashboard skips them as well.

A staging deploy from `main` that fails opens a GitHub issue labelled `staging-deploy`, with the run, the commit and the step that failed. A later failure adds a comment only when another step fails than last time, and the next deploy that works closes it. A cancelled run changes nothing.

## Behind the load balancer

A deploy starts the new copy of the API next to the old one, moves traffic over once the new one answers `GET /api/v2`, and then asks the old one to stop (SIGTERM). ECS kills a container that is still running 30 seconds later.

`configureServer` in `src/app.server.ts` handles the API's side:

- **Stopping.** The API starts no new scheduled job and takes no new connection, answers the requests it already has, lets running jobs and notification sends end, closes the database, and exits with code 0. After 25 seconds it gives up, logs `app.stop.timed_out` as an error and exits with code 1. Jobs are safe to cut: each one picks up what is left on its next run.
- **Idle connections.** The API keeps them open for 120 seconds, longer than the AWS load balancer's 60 and [Render's 75](https://render.com/tutorials/when-deploys-go-wrong/runtime-errors), so a request never arrives on a connection the API is just closing.

Migrations run before the new copy starts, so for a few minutes the old code works with the new tables. Add columns and tables in one deploy, and remove or rename what the old code still uses in a later one.

Work that no request waits for goes through `trackBackgroundWork` (`src/common/shutdown/background-work.ts`). `runScheduledJob` and the notification sender already do this. Close anything such work uses in `onApplicationShutdown`, after `backgroundWorkDone()`. `onModuleDestroy` is too early: it runs while requests are still being answered.

`GET /api/v2` says only that the process answers. It does not check the database on purpose: if it did, a database outage would make ECS stop every copy, and Render restart it. So `healthCheckPath` in `render/*.yaml` stays on it too. Whether the database answers is `GET /api/v2/health/database`, for an uptime check from outside ([alerting.md](./alerting.md#the-database-asked-from-outside)).
