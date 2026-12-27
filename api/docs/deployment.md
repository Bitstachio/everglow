# API deployment

How code on `main` reaches staging and production. Aimed at people joining the team.

## Why GitHub Environments

An older pattern is one long-lived branch per deploy target (`staging`, `production`, and so on). That forces you to merge or cherry-pick the same change across branches, and the branches drift. Staging and production stop meaning "the same commit at different gates" and start meaning "whatever happened to land on that branch."

We keep a single shipping line: `main`. **GitHub Environments** are the gates on that line, not separate histories. Each environment (`api-staging`, `api-production`) carries its own rules and deploy credentials:

- Staging can deploy without a human so `main` always has a live place to poke at.
- Production requires a reviewer in the Actions run, so a bad merge cannot walk straight into live traffic.
- Each environment gets a **dedicated, narrowly scoped AWS deploy role**, not the team's broad devops access. The job assumes that role to push the image, run migrations, and update the service.

The running app does not read its config from GitHub. **AWS holds the API's environment variables and secrets** (things like the database URL). The GitHub Environment only holds what the deploy job needs to talk to AWS.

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

## What happens when you merge

1. A pull request lands on `main` (with API changes, or a manual workflow run).
2. The staging workflow watches `api/`, but it excludes the whole `api/docs/` tree and other markdown under `api/`, so a docs-only merge does not redeploy. The directory is excluded as well as `*.md` so images or other files under `api/docs/` do not trigger a deploy either.
3. When the change counts, GitHub Actions starts the staging deploy against `api-staging`.
4. Staging applies migrations, deploys the service, and checks that the API answers. If the migrations can't be applied, for example because the database doesn't answer, the job tries five times in a little under a minute of waiting and then stops before it deploys: the version that was running stays up, and nothing is sent to ECS.
5. Only after staging succeeds is the same commit offered for `api-production`. That job does not start until staging has passed, and it still waits for someone with access to sign off.
6. After approval, production deploys the same way staging did.

Nothing is promoted by hand outside that chain. Staging is automatic. Production is deliberate, and it only opens on a commit whose staging deploy succeeded.

A staging deploy from `main` that fails opens a GitHub issue labelled `staging-deploy`, with the run, the commit and the step that failed. A later failure adds a comment only when another step fails than last time, and the next deploy that works closes it. A cancelled run changes nothing.

## No shell in production

`copilot svc exec` opens a shell in a running copy of the API. Staging allows it. Production doesn't (`exec: false` in `copilot/api/manifest.yml`), because nothing we do there needs one:

| To                                                       | Use                                                                                                                                                             |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Apply migrations                                         | The deploy job, which runs them from the repository                                                                                                             |
| Run SQL from a runbook, or restore data                  | The database provider's console, or a SQL client                                                                                                                |
| Run something from `scripts/`                            | Your own machine, with that environment's settings. The API's image doesn't contain them                                                                        |
| Read logs                                                | `copilot svc logs --app everglow --name api --env production`                                                                                                   |
| Change a setting or a secret                             | The manifest or `copilot secret init`, then a deploy                                                                                                            |
| Run one command in the API's image, next to the live one | [`copilot task run`](https://aws.github.io/copilot-cli/docs/commands/task-run/). `--generate-cmd everglow/production/api` prints it with the settings filled in |

**In an emergency** that none of these can solve:

1. Set `exec: true` under `production` in the manifest, in a pull request like any other change, and deploy it. Only copies started after that deploy have a shell.
2. Open it with `copilot svc exec --app everglow --name api --env production`.
3. Set it back to `false` and deploy again as soon as you are done.

After both deploys, check with `copilot svc status --app everglow --name api --env production` that the running copy is a new one. ECS doesn't replace a copy only because this setting changed. If the old one is still there, run `copilot svc deploy` for production again with `--force`.

## Behind the load balancer

A deploy starts the new copy of the API next to the old one, moves traffic over once the new one answers `GET /api/v2`, and then asks the old one to stop (SIGTERM). ECS kills a container that is still running 30 seconds later.

`configureServer` in `src/app.server.ts` handles the API's side:

- **Stopping.** The API starts no new scheduled job and takes no new connection, answers the requests it already has, lets running jobs and notification sends end, closes the database, and exits with code 0. After 25 seconds it gives up, logs `app.stop.timed_out` as an error and exits with code 1. Jobs are safe to cut: each one picks up what is left on its next run.
- **Idle connections.** The API keeps them open for 65 seconds, longer than the load balancer's 60, so a request never arrives on a connection the API is just closing.

Migrations run before the new copy starts, so for a few minutes the old code works with the new tables. Add columns and tables in one deploy, and remove or rename what the old code still uses in a later one.

Work that no request waits for goes through `trackBackgroundWork` (`src/common/shutdown/background-work.ts`). `runScheduledJob` and the notification sender already do this. Close anything such work uses in `onApplicationShutdown`, after `backgroundWorkDone()`. `onModuleDestroy` is too early: it runs while requests are still being answered.

`GET /api/v2` says only that the process answers. It does not check the database on purpose: if it did, a database outage would make ECS stop every copy.
