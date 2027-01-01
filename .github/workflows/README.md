# Workflows

What runs on GitHub Actions. The comments in each file explain its details.

| Workflow                                                                                  | What it does                                                                                                     | When it runs                                                                | Secrets                                                                                            |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| **CI** ([`ci.yml`](ci.yml))                                                               | Lint, types, tests and builds of the areas that changed, and a scan of the commits for secrets                   | Every pull request, every push to `main`                                    | None                                                                                               |
| **Smoke test: iOS** ([`ios-smoke.yml`](ios-smoke.yml))                                    | Builds the app and uses it on an iPhone simulator, against staging                                               | Nightly at 08:00 UTC, by hand, pull requests with the `ios-smoke` label     | [Smoke test secrets](../../mobile/docs/smoke-tests.md#required-secrets)                            |
| **Smoke test: Android** ([`android-smoke.yml`](android-smoke.yml))                        | The same on an Android emulator                                                                                  | Nightly at 10:00 UTC, by hand, pull requests with the `android-smoke` label | The same                                                                                           |
| **Deploy: API to staging** ([`deploy-api-staging.yml`](deploy-api-staging.yml))           | Applies the database migrations, then deploys the API on Render                                                  | Pushes to `main` that change `api/` (not its docs), by hand                 | [Secrets of the `api-staging` environment](../../api/docs/deployment.md#what-the-deploy-job-needs) |
| **Deploy: dashboard to staging** ([`deploy-admin-staging.yml`](deploy-admin-staging.yml)) | Deploys the staff dashboard on Vercel, then checks that its sign-in page shows                                   | Pushes to `main` that change `admin/` (not its docs), by hand               | [Secrets of the `admin-staging` environment](../../admin/docs/deploy.md#staging-deploys-by-itself) |
| **Deploy: website** ([`deploy-landing.yml`](deploy-landing.yml))                          | Builds `landing/` and puts it on GitHub Pages                                                                    | Pushes to `main` that change `landing/`, by hand                            | None, only the repository variables named in the file                                              |
| **PR: summary** ([`pr-makeup.yml`](pr-makeup.yml))                                        | Comments what a pull request's changed lines are made of. It never blocks a merge                                | Every pull request                                                          | None                                                                                               |
| **PR: review** ([`review-check.yml`](review-check.yml))                                   | Sets the `Review` status once the current version of a pull request [was reviewed](../../.context/pr-reviews.md) | Every pull request, and comments and reviews on it                          | None                                                                                               |

`main` requires the check named `CI` (the `ci-success` job in `ci.yml`), so keep that name.

## Start one by hand

Only the smoke tests and the deploys can be started by hand: in Actions, choose the workflow and **Run workflow**, or:

```sh
gh workflow run ios-smoke.yml --ref <branch>
gh workflow run android-smoke.yml --ref <branch>
gh workflow run deploy-api-staging.yml
gh workflow run deploy-admin-staging.yml
gh workflow run deploy-landing.yml
```

The smoke tests share their test users, so only one runs at a time and the others wait.

## Read more

- [Smoke tests](../../mobile/docs/smoke-tests.md): what a run does, retries, caches and what to do when a nightly fails
- [API deployment](../../api/docs/deployment.md): environments, Render and what happens when you merge
- [Dashboard deployment](../../admin/docs/deploy.md): Auth0, Neon, Vercel and every later deploy
- [Website](../../landing/README.md#deploy-github-pages): GitHub Pages, the domain and the variables

The workflows' scripts and their tests are in [`.github/scripts`](../scripts).
