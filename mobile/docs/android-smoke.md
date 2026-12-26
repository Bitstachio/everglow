# Android smoke (Android CI)

Android smoke is the GitHub Actions job that builds the Android Release APK on a Linux runner with KVM and runs the Maestro smoke suite on an Android emulator against the staging API. It mirrors [Mac smoke](./mac-smoke.md) for Android.

Workflow: [`.github/workflows/android-smoke.yml`](../../.github/workflows/android-smoke.yml).

## What a run does

1. Checks the required secrets, then verifies that the staging API answers `GET /api/v2`.
2. Installs JS dependencies and the Maestro CLI (verified by SHA-256).
3. Prebuilds the native Android project and compiles a single-ABI (`x86_64`) Release APK with Gradle (no Metro).
4. Boots a headless `pixel_7` emulator (Android API 35, `google_apis`, `x86_64`) with animations disabled, installs the APK, pushes `.maestro/fixtures/smoke-photo.jpg`, and runs `pnpm test:e2e:login:android:ci`.
5. Scrubs secrets from `.maestro/results/`, uploads the results artifact, and writes the job summary.

## When it runs

| Trigger             | When                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `schedule`          | Nightly at 09:00 UTC on `main` (one hour after Mac smoke at 08:00 UTC)                      |
| `workflow_dispatch` | By hand on any branch: `gh workflow run android-smoke.yml --ref <branch>`                   |
| `pull_request`      | When the `android-smoke` label is added, and on each push or reopen while the PR carries it |

```sh
gh workflow run android-smoke.yml --ref <branch-with-workflow>
gh pr edit <number> --add-label android-smoke
```

Android smoke shares the `macos-smoke-e2e-user` concurrency group with Mac smoke because both workflows sign in as the same seeded staging E2E user. Runs never overlap and running jobs are never cancelled.

## Required secrets and retries

Uses the exact same repository secrets, secret-scrubbing step (`scripts/scrub-maestro-results.ts`), and single-retry failure classification (`scripts/run-maestro-login-android.ts` → `scripts/run-maestro-smoke.ts`) as [Mac smoke](./mac-smoke.md). Nightly failures open a GitHub issue with the `android-smoke` label and close it automatically when a nightly run passes again.
