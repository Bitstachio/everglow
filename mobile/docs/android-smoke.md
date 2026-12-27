# Android smoke (Android CI)

Android smoke is the GitHub Actions job that builds the Android Release APK on a Linux runner with KVM and runs the Maestro smoke suite on an Android emulator against the staging API. It mirrors [Mac smoke](./mac-smoke.md) for Android.

Workflow: [`.github/workflows/android-smoke.yml`](../../.github/workflows/android-smoke.yml).

## What a run does

1. Checks the required secrets, then verifies that the staging API answers `GET /api/v2`.
2. Installs JS dependencies and the Maestro CLI (verified by SHA-256).
3. Prebuilds the native Android project and compiles a single-ABI (`x86_64`) Release APK with Gradle (no Metro).
4. Boots a headless `pixel_7` emulator (Android API 35, `google_apis`, `x86_64`) with animations disabled, installs the APK, pushes `.maestro/fixtures/smoke-photo.jpg`, and runs `pnpm test:e2e:login:android:ci`.
5. Keeps only the files on the upload list of `scrub-maestro-results.ts` (no device logs or screen hierarchies), scrubs secrets from them, uploads the results artifact, and writes the job summary.

## When it runs

| Trigger             | When                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `workflow_dispatch` | By hand on any branch: `gh workflow run android-smoke.yml --ref <branch>`                   |
| `pull_request`      | When the `android-smoke` label is added, and on each push or reopen while the PR carries it |

Nightly `schedule` runs are left off until a manual `workflow_dispatch` run passes. Then use another time than the Mac nightly (08:00 UTC), such as 10:00 UTC (`0 10 * * *`). GitHub can start scheduled runs hours late, so the two can still overlap; the later one then waits for the other.

```sh
gh workflow run android-smoke.yml --ref <branch-with-workflow>
gh pr edit <number> --add-label android-smoke
```

Android smoke shares the `macos-smoke-e2e-user` concurrency group with Mac smoke because both workflows sign in as the same seeded staging E2E user. Runs never overlap and running jobs are never cancelled. GitHub keeps one waiting run per group: a newer run that has to wait replaces it.

The smoke leaves out the `event` and `sign-out` flows (`--exclude-tags event,sign-out`). Leave them out together: with only `event` left out, Maestro runs the flow listed after it on its own, even when the login fails.

## Required secrets and retries

Uses the exact same repository secrets, secret-scrubbing step (`scripts/scrub-maestro-results.ts`), and single-retry failure classification (`scripts/run-maestro-login-android.ts` → `scripts/run-maestro-smoke.ts`) as [Mac smoke](./mac-smoke.md). Nightly failures open a GitHub issue with the `android-smoke` label and close it automatically when a nightly run passes again.
