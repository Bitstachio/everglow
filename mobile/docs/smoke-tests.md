# Smoke tests

Two GitHub Actions workflows build the app and run the same Maestro flows against the staging API: login, profile, account settings, joining with a bad invite, event upload, two people in one event, then sign-out. This page covers how they run: triggers, secrets, failure handling, retries, artifacts and caches. The flows themselves, and how to run them on your own phone or simulator, are in [E2E tests (Maestro)](./e2e.md). The short pass by hand is the [smoke suite](./qa/smoke-suite.md).

|             | Smoke test: iOS                                           | Smoke test: Android                                                         |
| ----------- | --------------------------------------------------------- | --------------------------------------------------------------------------- |
| Workflow    | [`ios-smoke.yml`](../../.github/workflows/ios-smoke.yml)  | [`android-smoke.yml`](../../.github/workflows/android-smoke.yml)            |
| Label       | `ios-smoke`                                               | `android-smoke`                                                             |
| Nightly     | 08:00 UTC, on `main`                                      | 10:00 UTC, on `main`                                                        |
| Runs on     | A hosted Mac                                              | A Linux runner with KVM                                                     |
| Phone       | iPhone 17 simulator, iOS 26.5                             | `pixel_7` emulator, Android API 35 (`google_apis`, `x86_64`), no animations |
| App         | Release simulator app, built with `xcodebuild` (no Metro) | Release APK for `x86_64` only, built with Gradle (no Metro)                 |
| Time limit  | 90 minutes                                                | 90 minutes                                                                  |
| Test script | `pnpm test:e2e:login:ios:ci`                              | `pnpm test:e2e:login:android:ci`                                            |

## What a run does

1. Checks the required secrets, then that the staging API answers ([Fail fast](#fail-fast)).
2. On iOS, picks the pinned simulator and starts booting it.
3. Installs JS dependencies and the Maestro CLI, prebuilds the native project, and builds the app.
4. Waits for the simulator, or boots the emulator, then installs the app and adds `.maestro/fixtures/smoke-photo.jpg` to the phone's photos.
5. Runs the test script. It runs the smoke suite (`--include-tags smoke`) against the app already on the phone, and does not prebuild or rebuild. A retry runs the whole suite again, from login ([Retries](#retries)).
6. Scrubs secrets from the results, uploads them as an artifact, and writes the job summary.

## When it runs

| Trigger             | When                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------- |
| `schedule`          | Every night, on `main`                                                                 |
| `workflow_dispatch` | By hand, on any branch that has the workflow                                           |
| `pull_request`      | When the workflow's label is added, and on each push or reopen while the PR carries it |

```sh
gh workflow run ios-smoke.yml --ref <branch>   # or android-smoke.yml
gh pr edit <number> --add-label ios-smoke      # or android-smoke, to run it on a pull request
```

Without the label, a pull request's run shows the job as skipped and costs no minutes. The workflows use `pull_request`, never `pull_request_target`, because the repository is public. Pull requests from forks get no secrets, so their run fails at the secrets check with a message saying so; push the branch to this repository and dispatch it instead.

Every run signs in as the same seeded staging users, so both workflows use one concurrency group for the whole repository (`smoke-test-accounts`). A running test is never cancelled. Later runs wait for their turn, up to 100 of them (`queue: max`). The Android nightly starts two hours after the iOS one for the same reason. GitHub can start scheduled runs hours late, so the two can still meet; the later one then waits. Every push to a labelled pull request adds a run, and an older one still waiting is not dropped, so cancel the ones you no longer need.

Because runs never overlap, two CI runs never delete each other's `Smoke-…` event. A local run at the same time as CI still can.

## Try it in Chrome first

A run on GitHub takes about half an hour or more. After a change to a flow, or to a screen that a flow uses, run the same flows in Chrome, from `mobile/`. All of them take six to seven minutes, most single ones less than two:

```sh
pnpm preview smoke               # builds the app for Chrome and runs the flows, three at a time
pnpm preview smoke event-upload  # one flow
```

It needs Google Chrome and [Maestro](./e2e.md), but no simulator, account or staging. The flows are the same files, without `join-paste-invalid`, which opens a link that only a phone can. The login page, the photo picker and the API are made up ([`smoke.ts`](../scripts/preview/smoke.ts)). The login runs twice: with the email and the password on two pages, as on staging, and with both on one. One more run, `clean-up`, checks that `helpers/return-to-first-account.yaml` ends on the first account when the browser still knows the second. When a flow fails, its pictures are in `.preview/out/smoke/`; a flow that passed leaves none. A line such as `no answer: POST /events` means that the made-up API needs that request too. `not deleted: Smoke-…` means that the flow left its event behind, which also fails the run. `again   …` means that Maestro lost its connection to Chrome, which is [a bug in Maestro](https://github.com/mobile-dev-inc/Maestro/issues/3775). Only then does the flow start again, once. The pictures of its first try stay in a folder that ends in `-lost`. A page that hangs isn't tried again.

It finds a wrong name, a missing step or a wrong order. It can't check the real Auth0 page, the phone's own popups, keyboard and photo picker, or staging, so a change to the flows still needs one run on GitHub.

CI runs it on every pull request that changes `mobile/`, as **Mobile: smoke test in Chrome**. The log names the flow that failed, and its pictures are in the `preview-smoke-1` download (`-2` after a rerun) at the bottom of the run's page for five days. It does not block a merge yet.

## When a nightly fails

A nightly run belongs to no pull request, so the `report` job opens a GitHub issue with that workflow's label. While one is open, each further failure adds a comment with its run. The first nightly of that workflow that passes closes it. The job finds the issue by its label, not by its title. This alert is the one use of GitHub Issues here: work is tracked in Linear.

If Auth0 says "Callback URL mismatch", the tenant doesn't accept the app's address yet. [`infra/auth0`](../../infra/auth0) has the addresses it needs.

## Required secrets

| Secret                                   | Purpose                                                                            |
| ---------------------------------------- | ---------------------------------------------------------------------------------- |
| `E2E_EMAIL` / `E2E_PASSWORD`             | Auth0 test user for Universal Login                                                |
| `E2E_GUEST_EMAIL` / `E2E_GUEST_PASSWORD` | A second Auth0 test user, who joins the first one's event                          |
| `EXPO_PUBLIC_API_URL`                    | Public HTTPS API (not `localhost`); Auth0 on that API must match the mobile tenant |
| `EXPO_PUBLIC_AUTH0_DOMAIN`               | Native app Auth0 domain                                                            |
| `EXPO_PUBLIC_AUTH0_CLIENT_ID`            | Native app client id                                                               |
| `EXPO_PUBLIC_AUTH0_AUDIENCE`             | API audience (same as API `AUTH0_AUDIENCE`)                                        |

The accounts need no profile. When one has none, its first sign-in fills in sign-up once (`helpers/sign-up.yaml`), so a new database or Auth0 tenant needs no seed for them.

Only the steps that use the test accounts get them: the secrets check, the smoke and the scrub. The others run without it.

To change the Maestro version, set `MAESTRO_VERSION` and `MAESTRO_SHA256` together. The checksum of `maestro.zip` is in `checksums_sha256.txt` on that release. The job stops when the download doesn't match.

## Artifacts and secrets

Each run, failed or not, uploads these files from `.maestro/results/` and keeps them for 7 days:

- `report.xml`, `attempts.json` and the `attempt-N.log` files, and `attempt-N-device-lost.log` when adb lost the emulator
- each flow's `commands.json`, `maestro.log` and `screenshots/`
- the pictures a flow takes itself with `takeScreenshot`, from `takeScreenshot/`. Anyone can open them, so never take one of the sign-in page, the account's email or an invite

The list is `UPLOADED` in `scripts/scrub-maestro-results.ts`, which deletes everything else first. To upload another file, add it there. For device logs or screen hierarchies, run the flow on your own simulator.

The repository is public, so its workflow artifacts are too. Maestro writes every `-e` value into `commands.json`, including both accounts' emails and passwords, so the same script then replaces these values, and the code in any invite link, with `***` in text files, deletes any binary file that holds one, and fails the step if one is still present. A picture that may show an invite or the second account is deleted before that ([Two people](./e2e.md#two-people-invite-join-share)). It looks for each value whole and typed in parts, and refuses a value shorter than 8 characters. The upload is skipped when the scrub step fails. Pass any new secret you add as a Maestro `-e` value to that step too.

## Fail fast

- **Staging preflight.** Right after the secrets check, `scripts/check-maestro-api.sh` calls the API's liveness route `GET /api/v2` (`api/src/app.controller.ts`, the same path as the load balancer health check) up to four times with a 10 s timeout. If staging does not answer, the job fails in under a minute instead of after the build.
- **Internet in the emulator (Android).** Sometimes the emulator starts without internet, and then no sign-in works, in the retry either. `scripts/check-emulator-internet.sh` checks it before the app is installed, and boots the emulator again once. When there is still none, the job stops and says so: start the run again.
- **Pinned simulator (iOS).** `SIM_DEVICE` and `SIM_RUNTIME` in `ios-smoke.yml` pin the iPhone model and iOS runtime (`iPhone 17` on `iOS 26.5`, from the `macos-26-arm64` image). `scripts/pick-maestro-simulator.ts` prints the device it chose. When the image no longer has that runtime, it uses the newest iOS runtime with the same model and adds a warning annotation to the run; when no runtime has the model, it fails and lists every available iPhone.
- **Boot overlaps the build (iOS).** The simulator starts booting before `pnpm install` and finishes while the app compiles. The job waits on `simctl bootstatus` only before installing the app. An already booted simulator is fine; any other boot error fails the step.
- **Sign-in errors in the app.** `helpers/login.yaml` asserts that the app's "Couldn’t sign in" alert is not showing once the sign-in tap has had time to open Auth0, so an app error fails in seconds instead of after the two-minute wait for the Auth0 page. The helper restarts the sign-in only when a page gets stuck, at most three times, and checks for the alert before each restart, so a sign-in that failed once can't pass on a later try. When any later step fails, the CI script reads the screen hierarchy Maestro saved for the failing command (`commands.json` points at `screen-hierarchy/step-*.json`), prints it as `Screen at failure (attempt N): …`, and classifies it with the log. "Couldn’t sign in", `OSStatus`, `errSec…`, "… the Keychain" and Auth0's "Wrong email or password" on screen are clear failures, so they are not retried. The app that these jobs build (`EXPO_PUBLIC_SMOKE_TEST=1`) ends the alert with the kind of failure: `(network)`, `(keychain)`, `(refused)` or `(unknown)` (`lib/sign-in-failure.ts`).
- **Waits count from the last tap.** Maestro counts the `timeout` of `extendedWaitUntil` from the last tap, opened link or app launch, not from the start of the step. When a wait follows another one, write the time of both together. `scripts/maestro-ids.test.ts` finds two waits in a row whose second is not longer.

## Retries

`pnpm test:e2e:login:ios` and `pnpm test:e2e:login:android` on a laptop run once. The CI scripts (`scripts/run-maestro-login-ios.ts` and `scripts/run-maestro-login-android.ts`, both through `scripts/run-maestro-smoke.ts`) classify a failed attempt from the Maestro log, `report.xml` and the text on screen when the failing command ran, then retry **once** or stop:

| Class     | What it looks like                                                                                                                                                                                                                          | What the job does          |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| flake     | XCTest driver or simulator unreachable, connection refused to `127.0.0.1`, `kAXErrorInvalidUIElement`, failed to get the view hierarchy                                                                                                     | Retry the Maestro run once |
| ambiguous | Element not found, assertion timeout, Auth0 web view still loading, empty output, any other failure that is not clearly deterministic                                                                                                       | Retry the Maestro run once |
| clear     | Wrong email or password, the app's "Couldn’t sign in" alert, a Keychain `OSStatus` error, required Auth0 fields, account being deleted, Auth0 not configured, onboarding failed, flow parse error, Maestro invocation error, `pnpm` missing | Fail immediately           |

Each run gives Maestro's own driver five minutes to start (`MAESTRO_DRIVER_STARTUP_TIMEOUT` in `scripts/run-maestro-smoke.ts`, for both phones), because GitHub's machines are sometimes several times slower than usual.

A clear pattern wins when the same log also contains a driver error, so a rejected password is not retried. A second failure fails the job even if it still looks transient. The class is printed on its own line, for example `Maestro login smoke attempt 1 failed (flake). Retrying once without rebuilding.` or `Maestro login smoke passed on attempt 2 after a flake failure.`

A retry usually lands on Auth0's "Authorize App" consent page instead of the login form, because the first attempt's Auth0 web session survives `clearState`. `helpers/login.yaml` handles that page (see [Login helper](./e2e.md#login-helper)).

A retry can also find the invite link that "Two people" copied in the first attempt, because the phone keeps its clipboard. On iOS the first flow installs the app again, so iOS treats the link as another app's text and asks before Everglow may paste it. "Join: wrong links" refuses that. On Android nothing asks: the link is in the field, and the flow erases it.

Maestro replaces `report.xml` on each run. Before a retry, the first attempt is copied to `.maestro/results/attempt-1/`. Logs are `attempt-1.log` and, when a retry ran, `attempt-2.log`. The root `report.xml` is the last attempt. Routine startup text such as `XCTest driver started` does not count as a flake.

### When Everglow crashes

After each attempt the script looks for crashes of Everglow: on iOS in the crash reports on the Mac (`scripts/ios-crash-reports.ts`), on Android in the emulator's event log (`scripts/android-crash-events.ts`).

- **A crash** fails the run, even when the retry passes.
- **"Not responding"** (Android only) does not, because GitHub's emulator is sometimes that slow. The run gets a warning, and when the attempt and its retry failed, the summary calls it the likely reason.
- **If the script can't look**, the run fails, and the summary says that the crash check didn't work.

The job summary shows the error type, on iOS also the top lines of the crash, and nothing else, because the rest can hold private details and the results are public. The log always has a line such as `Everglow in attempt 1: 0 crashes, 0 times not responding`. macOS can write a report half a minute late, so on iOS the script waits up to 40 seconds after the last attempt. A late report of the first attempt is counted in the second.

The emulator hides Android's "isn't responding" and crash dialogs (`hide_error_dialogs`), because one about the launcher covered Everglow and failed two attempts. Android then stops the program instead of asking. That also hides a dialog about Everglow, so don't remove the check without the setting.

### When adb loses the emulator

Sometimes the connection between adb and the emulator breaks for a moment, and Maestro does not connect again. We don't know why yet. The class is then `lost-device`, but only when the first step that failed got adb's own answer, "device offline" or "not found".

- **The suite runs once more**, at most once per run, when the emulator is back for five seconds in a row and Everglow did not crash. The normal retry stays available, so a run has at most three attempts. A second loss fails the run.
- **Each loss adds a `Smoke test: Android device lost` warning** to the run.
- **`attempt-N-device-lost.log`** helps to find the reason: the lines of the adb server and of adbd about the connection, restarts of adbd, programs stopped to free memory, and the runner's memory and load. A new process id of adbd means that it was restarted.

The results are public, and adb carries what Maestro types. So `scripts/android-device-loss.ts` shows only the messages on its list, and counts the rest. Never add one that can hold a command or typed text.

### When iOS does not open the invite link

Sometimes iOS takes the tap on "Open" and still stays on its home screen. "Join: wrong links" then opens the link once more, as a person would. It does this only from the home screen, so a page of Everglow that never finishes loading still fails. Each time adds a `Smoke test: iOS second opening` warning to the run, so it can be counted like a retry (below).

### Where retries are recorded

`scripts/maestro-attempt-summary.ts` keeps each attempt's result, failure class and duration in three places:

| Where                                                                     | What                                                                                                         | Kept               |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------ |
| Job summary (the run's Summary page)                                      | Phone and runtime, one row per attempt, the results artifact name and download link                          | As long as the run |
| `Smoke test: iOS retry` or `Smoke test: Android retry` warning annotation | Only when a retry rescued the run: `Login smoke passed on attempt 2 after a flake failure.` (or `ambiguous`) | As long as the run |
| `attempts.json` in the artifact                                           | `outcome`, `rescuedFrom`, device, runtime and the attempts array                                             | Artifact, 7 days   |

A first-try pass records no warning. A clear failure is never retried, so it is never counted as a rescued flake. To list rescued runs, query the annotations; the job id is also its check run id. For Android, use its workflow file and title:

```sh
gh run list --workflow ios-smoke.yml --limit 50 --json databaseId -q '.[].databaseId' |
  while read -r run; do
    gh api "repos/Bitstachio/everglow/actions/runs/$run/jobs" -q '.jobs[].id' |
      while read -r job; do
        gh api "repos/Bitstachio/everglow/check-runs/$job/annotations" \
          -q ".[] | select(.title == \"Smoke test: iOS retry\") | \"$run \(.message)\""
      done
  done
```

## Caches

The hosted runner is ephemeral. Cross-run speedups come from Actions caches. Bump `CACHE_EPOCH` in a workflow to invalidate every layer it keeps.

| Layer                     | Path                                    | Key inputs                                                                 | Notes                                                                                                                                                                                                           |
| ------------------------- | --------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pnpm store                | via `.github/actions/setup-pnpm`        | `mobile/pnpm-lock.yaml`                                                    | Already present before EV-210                                                                                                                                                                                   |
| Built app (iOS)           | `~/everglow-app`                        | epoch + Xcode + everything in `mobile/` but flows, docs, scripts and tests | On a hit the prebuild and the build are skipped, so a run that only changes the flows is about 10 minutes shorter                                                                                               |
| CocoaPods downloads (iOS) | `~/Library/Caches/CocoaPods`            | epoch + lockfile + Expo config                                             | Speeds `pod install` fetches during prebuild; does not cache `ios/Pods`                                                                                                                                         |
| Maestro CLI               | `~/.maestro`                            | version + checksum                                                         | Skips the download on a hit                                                                                                                                                                                     |
| Gradle (Android)          | `~/.gradle/caches`, `~/.gradle/wrapper` | epoch + lockfile + Expo config                                             | Saved after a successful build                                                                                                                                                                                  |
| Xcode DerivedData (iOS)   | not cached                              |                                                                            | Measured and dropped: prebuild regenerates `ios/` and `pnpm install` writes `node_modules` fresh each run, so Xcode recompiled a restored tree anyway (warm run `42901234610`). The built app is reused instead |

A run restores caches saved on its own branch or on `main` (and, for a pull request, on its base branch), never from a sibling branch ([GitHub docs](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching)). Caches saved on a feature branch only speed up later runs of that branch; caches saved by a run on `main` speed up every branch.

The workflow restores each cache with `actions/cache/restore` and saves it with `actions/cache/save`, so a cold run keeps its caches even when the smoke fails. The Maestro CLI is saved right after install, before any flow can write session files under `~/.maestro`. CocoaPods downloads are saved after a successful prebuild and the Gradle files after a successful build, in an `always()` step at the end of the job. An exact-key hit is not saved again. Saving needs no extra `permissions`: the cache service uses the job's cache token, whose access comes from the trigger's `cache-mode` (write for `workflow_dispatch`, `schedule` and `push`), not from `GITHUB_TOKEN` scopes.

## iOS build and signing

The simulator build keeps Xcode's ad hoc signing. Do not pass `CODE_SIGNING_ALLOWED=NO`: an unsigned app has no Keychain entitlement, and Auth0 sign-in then fails in the app with `OSStatus -34018`. The build step fails if the `.app` is not signed.

The build uses `xcodebuild` with a fixed `-derivedDataPath` instead of `expo run:ios`, and builds only the runner's architecture (`ARCHS=$(uname -m)`, `ONLY_ACTIVE_ARCH=YES`). That cut the build step below the baseline, but runner speed decides most of the build time (see the table).

### Measured run times

Measured on `macos-latest` (`macos-26-arm64`, Xcode 26.6). Job time runs from job start to end and excludes the queue. Hosted Mac runners vary a lot from run to run (the simulator boot alone took 1 to 3.5 min in these runs).

| Run                                                                    | Job                      | Build step  | Notes                                                                              |
| ---------------------------------------------------------------------- | ------------------------ | ----------- | ---------------------------------------------------------------------------------- |
| `41856393315`, baseline: `expo run:ios`, both simulator architectures  | 41 min                   | 28.6 min    | Login passed                                                                       |
| `42893320031`, cold: single-arch `xcodebuild`, all caches missed       | 16 min                   | 6.5 min     | Smoke failed at Auth0 sign-in, a rejected password, after the build                |
| `42901234610`, warm: Maestro, CocoaPods and DerivedData caches all hit | not measured (cancelled) | over 10 min | Cancelled during the build; DerivedData restore took 36 s and the build recompiled |
| `42904800710`, cold on another branch (stack top, more flows)          | 37 min                   | 14.5 min    | Login passed; most of the job is the extra flows                                   |
| `42911090551`, Maestro and CocoaPods hit, DerivedData missed           | 46 min                   | 22.2 min    | Login passed on attempt 1                                                          |
| `42918743372`, cold: all caches missed, no DerivedData step            | 39 min                   | 23.5 min    | Login passed on attempt 1                                                          |

Without the DerivedData cache, the single-arch build step took 6.5 to 23.5 min across four runs, and three of them took 14.5 to 23.5 min. The baseline took 28.6 min. Runner speed matters more than the build changes: `42893320031`'s 6.5 min is the fastest run so far, not the usual time, so plan for about 15 to 25 min.
