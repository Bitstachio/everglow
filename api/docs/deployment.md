# API deployment

How code on `main` reaches staging and production. Aimed at people joining the team.

## Why GitHub Environments

An older pattern is one long-lived branch per deploy target (`staging`, `production`, and so on). That forces you to merge or cherry-pick the same change across branches, and the branches drift. Staging and production stop meaning "the same commit at different gates" and start meaning "whatever happened to land on that branch."

We keep a single shipping line: `main`. **GitHub Environments** are the gates on that line, not separate histories. Each environment (`api-staging`, `api-production`) carries its own rules and deploy credentials:

- Staging can deploy without a human so `main` always has a live place to poke at.
- Production requires a reviewer in the Actions run, so a bad merge cannot walk straight into live traffic.
- Each environment gets a **dedicated, narrowly scoped AWS deploy role**, not the team's broad devops access. The job assumes that role to push the image, run migrations, and update the service.

The running app does not read its config from GitHub. **AWS holds the API's environment variables and secrets** (things like the database URL). The GitHub Environment only holds what the deploy job needs to talk to AWS.

## What happens when you merge

1. A pull request lands on `main` (with API changes, or a manual workflow run).
2. The staging workflow watches `api/`, but it excludes the whole `api/docs/` tree and other markdown under `api/`, so a docs-only merge does not redeploy. The directory is excluded as well as `*.md` so images or other files under `api/docs/` do not trigger a deploy either.
3. When the change counts, GitHub Actions starts the staging deploy against `api-staging`.
4. Staging applies migrations, deploys the service, and checks that the API answers. If the migrations can't be applied, for example because the database doesn't answer, the job tries five times in a little under a minute of waiting and then stops before it deploys: the version that was running stays up, and nothing is sent to ECS.
5. Only after staging succeeds is the same commit offered for `api-production`. That job does not start until staging has passed, and it still waits for someone with access to sign off.
6. After approval, production deploys the same way staging did.

Nothing is promoted by hand outside that chain. Staging is automatic. Production is deliberate, and it only opens on a commit whose staging deploy succeeded.
