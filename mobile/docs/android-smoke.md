# Phone test: Android

This GitHub Actions workflow builds the Android Release APK on a Linux runner with KVM and runs the same Maestro flows as on an iPhone on an Android emulator against the staging API. It mirrors [Phone test: iPhone](./mac-smoke.md).

Workflow: [`.github/workflows/android-smoke.yml`](../../.github/workflows/android-smoke.yml), shown on GitHub as **Phone test: Android**.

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

Nightly `schedule` runs are left off until a manual `workflow_dispatch` run passes. Then use another time than the iPhone nightly (08:00 UTC), such as 10:00 UTC (`0 10 * * *`). GitHub can start scheduled runs hours late, so the two can still overlap; the later one then waits for the other.

```sh
gh workflow run android-smoke.yml --ref <branch-with-workflow>
gh pr edit <number> --add-label android-smoke
```

It shares the `macos-smoke-e2e-user` concurrency group with the iPhone test because both workflows sign in as the same seeded staging E2E user. Runs never overlap and running jobs are never cancelled. Every other run waits for its turn; see [When it runs](./mac-smoke.md#when-it-runs) in the iPhone guide.

## Required secrets and retries

Uses the exact same repository secrets, secret-scrubbing step (`scripts/scrub-maestro-results.ts`), and single-retry failure classification (`scripts/run-maestro-login-android.ts` → `scripts/run-maestro-smoke.ts`) as the [iPhone test](./mac-smoke.md). Nightly failures open a GitHub issue with the `android-smoke` label and close it automatically when a nightly run passes again.
