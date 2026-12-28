# E2E tests (Maestro)

This document covers end-to-end testing for the Everglow mobile app: what we use, where flows live, and how to set up a machine to run them. It is not a Maestro tutorial; use the [official Maestro docs](https://docs.maestro.dev/) for flow syntax.

**Convention hierarchy:** E2E work follows [codebase conventions](./code-conventions.md). Flows live under `mobile/.maestro/` next to the Expo app; component tests stay beside their components and use Jest / RNTL (see [Testing](./testing.md)).

**Tool:** [Maestro](https://maestro.dev/) — a separate CLI (not an npm dependency). Flows are YAML under `.maestro/`; `config.yaml` controls discovery.

**Flows:**

| Name                               | Flow                            | Tags                  | What it checks                                                                                                                 |
| ---------------------------------- | ------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Sign in                            | `flows/login-smoke.yaml`        | `smoke`, `login`      | Fresh install, Auth0 login, lands on Home                                                                                      |
| Profile                            | `flows/profile.yaml`            | `smoke`, `profile`    | Home avatar opens your lab card (account settings), Back returns Home                                                          |
| Account pages                      | `flows/account-subscreens.yaml` | `smoke`, `account`    | Opens Usage, Blocked people, and Delete account from Account settings, then returns Home                                       |
| Join: wrong links                  | `flows/join-paste-invalid.yaml` | `smoke`, `join`       | Validates invalid paste input on Join, then opens an invalid `everglowmobile://` invite link (native only)                     |
| Event: create, add a photo, delete | `flows/event-upload.yaml`       | `smoke`, `event`      | Starts an event, adds a photo from the photo library, sees the photo in the event, then deletes the event                      |
| Two people: invite, join, share    | `flows/two-people.yaml`         | `smoke`, `two-people` | A second account joins an event with its link; both add a photo; the organizer deletes the guest's photo and removes the guest |
| Sign out                           | `flows/sign-out.yaml`           | `smoke`, `sign-out`   | Signs out from the profile and lands on Welcome. Runs last                                                                     |

`config.yaml` runs them in that order (`executionOrder`) by their names, so change a name in both places. It stops at the first failure. The other flows reuse the session the login flow leaves on the device. The sign-out comes last, because it ends that session. Both phones run the same flows. Don't leave one out by its tag: Maestro ends the order there, and runs any flow listed after it on its own, even when the login fails.

## Layout

| Path                   | Role                                                   |
| ---------------------- | ------------------------------------------------------ |
| `.maestro/config.yaml` | Flow discovery (`flows/**`)                            |
| `.maestro/flows/`      | Runnable YAML tests                                    |
| `.maestro/helpers/`    | Optional reusable subflows (`runFlow`); not standalone |
| `.maestro/fixtures/`   | Files the flows need on the device, such as the photo  |
| `.maestro/results/`    | Generated reports and debug output (gitignored)        |

Keep the Maestro workspace under `mobile/` because it targets this Expo app (bundle IDs, `testID`s, native builds). Needing a running API does not move the suite to the monorepo root.

## Install the CLI

Install Java 17 or newer, then follow the [official CLI installation guide](https://docs.maestro.dev/maestro-cli/how-to-install-maestro-cli). On macOS:

```sh
curl -fsSL "https://get.maestro.mobile.dev" | MAESTRO_VERSION=2.10.0 bash
export PATH="$PATH:$HOME/.maestro/bin"
maestro --version
```

This setup was syntax-checked with Maestro 2.10.0. The installer adds Maestro to your shell startup files; open a new terminal or use the `PATH` export above in an existing terminal. If Maestro reports an invalid `JAVA_HOME`, select an installed JDK without trailing whitespace. For Java 21 on macOS:

```sh
export JAVA_HOME="$(/usr/libexec/java_home -v 21)"
```

## Prepare the app

Run commands below from `mobile/`.

1. Install dependencies with `pnpm install --frozen-lockfile`.
2. Configure `mobile/.env` using `.env.example`, including a reachable API and working Auth0 settings. Android emulators use `http://10.0.2.2:3000` for a local API; iOS simulators use `http://localhost:3000`.
3. Boot an iOS simulator or Android emulator, then build and install the app with `pnpm ios` or `pnpm android`. This app uses native Auth0, so use a native build. Expo Go is not supported by these flows.
4. Keep Metro running for debug builds. If you use more than one checkout, run `lsof -nP -iTCP:8081 -sTCP:LISTEN` first: with two Metros on that port, the app can silently run the other checkout's code. Open the app, sign in with a test account, complete onboarding, and dismiss any development overlays before running the test. The API must remain available so the app can restore the session after relaunch.

## Run

```sh
# iOS simulator
pnpm test:e2e:ios

# Android emulator
pnpm test:e2e:android

# Smoke suite: all flows, starting with the login, which clears app state. The guest is
# the second account of the two-people flow. Export Auth0 creds in the shell — nested pnpm `--` breaks
# Maestro's argv:
E2E_EMAIL=user1@everglow.social E2E_PASSWORD='your-test-password' \
  E2E_GUEST_EMAIL=second-user@example.com E2E_GUEST_PASSWORD='the-other-password' \
  pnpm test:e2e:login:ios
```

The two flows with an event need a photo in the phone's library. Add the fixture once per simulator or emulator:

```sh
# iOS simulator
xcrun simctl addmedia booted .maestro/fixtures/smoke-photo.jpg

# Android emulator. The file needs the photo's own date first: Android ignores the date
# inside the photo when the file is newer, and shows today's date in the picker.
TZ=UTC touch -t 200101011200 .maestro/fixtures/smoke-photo.jpg
adb push .maestro/fixtures/smoke-photo.jpg /sdcard/Pictures/
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/smoke-photo.jpg
```

Point `EXPO_PUBLIC_API_URL` at staging when exercising seeded Neon users. Staging API Auth0 (`AUTH0_DOMAIN` / `AUTH0_AUDIENCE`) must match the mobile tenant or login succeeds in Auth0 and then fails on API calls. On iOS Simulator, disable Password AutoFill if Maestro cannot type into the Auth0 password field.

The platform scripts supply the app ID from `app.json`, `social.everglow.app` on iOS and Android.

For another build identifier, or to run one flow, pass the flow file. Its session must already be signed in:

```sh
maestro test -e APP_ID=com.example.app .maestro/flows/profile.yaml
```

A tag filter on the whole workspace must keep the login flow. Maestro refuses an `executionOrder` whose first flow was filtered out ("Could not find flows needed for execution in order").

With multiple devices connected, select one explicitly:

```sh
maestro --device <device-id> test -e APP_ID=social.everglow.app .maestro
```

The package scripts write JUnit output to `.maestro/results/report.xml` and diagnostic artifacts to `.maestro/results/`. Generated results are ignored by Git and Prettier. Each run replaces the JUnit report; copy it elsewhere before another run if needed.

Validate the sample's syntax without a device:

```sh
maestro check-syntax .maestro/flows/event-upload.yaml
```

## Profile: Home → lab card

`flows/profile.yaml` relaunches the app, waits for Home, taps the avatar, checks the lab card screen (`account-settings`, with its Username row), and uses its Back button (`account-settings-back`) to return Home. It does not save profile changes.

The flow keeps app data (`clearState: false`): it needs a signed-in, onboarded session. If it times out waiting for `events-profile-button`, check the API connection, sign in again, complete onboarding, and ensure Metro is serving the app.

## Event upload: start an event, add a photo, delete it

`flows/event-upload.yaml` runs against the shared staging API, as the E2E user:

1. Taps New event (`home-new-event`) and names the event `Smoke-<timestamp>`.
2. Creates it for today, the day a new event starts on, so it opens at once. Photos can only be added once it has opened.
3. Closes the envelope, and taps the shutter (`event-add-photos`).
4. Picks the fixture photo in the system photo picker by its date label (`Photo, January 01, 2001, …` on iOS, `Photo taken on Jan 1, 2001, …` on Android), taps Done (Add on older iOS and on Android), and waits up to two minutes for a photo in the event (`gallery-photo`).
5. Opens the photo full screen and closes it, then opens the invite, sees its link to share, and closes it.

`launchApp` grants Photos access, so no permission alert shows. The photo is `.maestro/fixtures/smoke-photo.jpg`, a 15 KB generated image. Its EXIF date, 1 January 2001, is older than every sample photo a simulator or emulator ships with, so its label in the picker is unique. CI adds it before Maestro runs.

**Cleanup.** `helpers/delete-smoke-events.yaml` deletes every event on Home named `Smoke-…`: it opens the event, cuts it if it is still open (only a closed event can be deleted), then deletes it from the event menu. The flow runs it in `onFlowStart`, for events an earlier run left behind, and in `onFlowComplete`, so its own event goes whether the flow passed or failed. If cleanup fails, the flow fails. The E2E account runs on the free plan, which allows a limited number of events at a time, so leftover events would otherwise block the next run. Don't name your own events `Smoke-…` on the E2E account.

## Two people: invite, join, share

`flows/two-people.yaml` uses one phone, so the two test accounts take turns. Ada is `E2E_EMAIL`, Ben is `E2E_GUEST_EMAIL`:

1. Ada starts an event, adds a photo, and copies the invite's link from the phone's share window.
2. Ben signs in, pastes the link on Join, and joins as someone who can add photos. On Ada's photo he can open the report form, but there is no way to delete the photo. He adds his own.
3. Ada signs in again, sees Ben's photo, deletes it, and removes Ben from the event.

**Ben never sends a report.** He closes the form without picking a reason. A report on an organizer's own photo goes to Everglow's safety team, not to the organizer, and an event with an open report can't be deleted ([moderation.md §3](../../docs/moderation.md#3-who-handles-a-report)), so each run would leave one behind. `scripts/maestro-ids.test.ts` fails when a flow taps a reason or the send button.

**Ben's name.** His first sign-in on a new database makes his profile as "Ben Smoke" (`helpers/sign-in-guest.yaml`). The flow tells the two people apart by that name, so don't change it in the app.

**Cleanup.** Only Ada can delete the event. When a step fails while Ben is signed in, `helpers/return-to-first-account.yaml` signs him out and Ada in before the event is deleted. The flows after this one also expect Ada.

**Copy on an iPhone.** Inside the iPhone's share window, Maestro 2.10.0 gets wrong positions (seen on iOS 26.5 and 27.3). So the flow taps "Copy" by its place in the window there, and right after that opens Join as Ada to check that the link was copied. When that check fails after a change of the phone model or of iOS, look at the window and correct the place in the flow.

**Pictures.** The results are public, and a picture can't be redacted. When a step of this flow fails, its picture is kept only if it shows an event, its people, Home, a photo or the report form: other pages can show Ben's email or the invite's link. In every flow, a picture of an invite is deleted (`removePrivatePictures` in `scripts/scrub-maestro-results.ts`).

## Rules for flows

The phone tests in CI run one at a time (see [When it runs](./mac-smoke.md#when-it-runs)), so two CI runs never delete each other's event. A local run at the same time as CI still can.

`scripts/maestro-ids.test.ts` runs with the unit tests. It fails when a flow uses an id that is no longer a `testID` in the app, so change the flow in the same pull request.

Add further test YAML files under `flows/`. Keep reusable subflows in a sibling `helpers/` directory and call them with `runFlow` so they are not discovered as standalone tests.

## Login helper

`helpers/login.yaml` taps `login-submit`, drives Auth0 Universal Login with `E2E_EMAIL` / `E2E_PASSWORD` (`helpers/sign-in-guest.yaml` gives it the second account's), and waits for `events-profile-button`. It handles both pages Auth0 can show: the login form on a fresh simulator, and the "Authorize App" consent page (it taps **Accept**) when an earlier login on the same simulator left an Auth0 web session behind. That session lives in the system web view's cookies, which `clearState` and `clearKeychain` do not clear, so a CI retry after a later flow failed lands on the consent page instead of the form. The staging Auth0 API has **Allow Skipping User Consent** enabled, so the **Accept** tap is meant only as a fallback for a tenant where it is off. Run `42913061684` still showed the consent page on its retry after that setting was turned on, so do not remove the fallback. On Android, Chrome sometimes shows a page but never gives its texts to Maestro; the helper then starts again from the app, at most three times. A wrong password still fails: the form path waits for Events, and the CI script reads "Wrong email or password" from the screen and classifies it `clear`. It is not discovered as its own test; `flows/login-smoke.yaml` calls it after `clearState: true`. An account without a profile lands on sign-up instead of Events; `helpers/sign-up.yaml` then fills in a name and a new username, accepts the terms and skips the photo. That happens once per database.

## CI: phone tests

The GitHub Actions workflow **Phone test: iPhone** ([`macos-smoke.yml`](../../.github/workflows/macos-smoke.yml)) builds a Release iOS app on a hosted Mac and runs this smoke suite against staging, nightly and on pull requests labelled `mac-smoke`. Its triggers, secrets, retries, artifacts and caches are in [Phone test: iPhone](./mac-smoke.md).

**Phone test: Android** ([`android-smoke.yml`](../../.github/workflows/android-smoke.yml)) runs the same flows on an Android emulator, nightly and on pull requests labelled `android-smoke`. See [Phone test: Android](./android-smoke.md).
