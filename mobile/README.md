# Everglow mobile

Expo app for iOS and Android. Product and architecture that also apply to the API live in the repo [`docs/`](../docs/) folder. How we write this app lives in [`docs/code-conventions.md`](docs/code-conventions.md).

## Get started

From `mobile/`:

```bash
corepack enable
pnpm install
pnpm start
```

`pnpm-workspace.yaml` sets `nodeLinker: hoisted`. Expo, Metro, and CocoaPods need a flatter `node_modules` than pnpm's default isolated layout.

Point the app at an API with `EXPO_PUBLIC_API_URL` in `mobile/.env`. Local API setup is in [api/docs/local-setup.md](../api/docs/local-setup.md).

## Native builds

Run `pnpm ios` or `pnpm android` to refresh the generated native project before building and installing the app. This keeps splash images, fonts and config plugins in sync when `ios/` or `android/` already exists. Extra run options still work, for example `pnpm ios --device`.

Changes to native splash artwork require a new native build; restarting Metro or reloading JavaScript does not update the installed splash. The launch screen shows only the Everglow wordmark. “Loading the roll” is an accessibility label, not visible copy.

## Tests

```bash
pnpm test
pnpm test:e2e:ios      # Maestro; see docs/e2e.md
pnpm test:e2e:android
```

Mobile E2E uses Maestro. Flows live in [`.maestro/`](.maestro/); setup and run instructions are in [docs/e2e.md](docs/e2e.md). The iOS CI job that runs them against staging is documented in [docs/mac-smoke.md](docs/mac-smoke.md). After installing the Maestro CLI, building the native app (`pnpm ios` / `pnpm android`), and signing in on a simulator/emulator, run the platform script from `mobile/`.

## Docs

| Topic                     | Doc                                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------- |
| Conventions (entry point) | [docs/code-conventions.md](docs/code-conventions.md)                                                 |
| Feature folders           | [docs/feature-code-organization.md](docs/feature-code-organization.md)                               |
| API client                | [docs/api.md](docs/api.md)                                                                           |
| Exception handling        | [docs/exception-handling.md](docs/exception-handling.md)                                             |
| Forms                     | [docs/forms.md](docs/forms.md)                                                                       |
| Theme / UI scale / icons  | [docs/theme.md](docs/theme.md), [docs/ui-scale.md](docs/ui-scale.md), [docs/icons.md](docs/icons.md) |
| Testing / E2E             | [docs/testing.md](docs/testing.md), [docs/e2e.md](docs/e2e.md)                                       |
| Phone test: iPhone (CI)   | [docs/mac-smoke.md](docs/mac-smoke.md)                                                               |
| Phone test: Android (CI)  | [docs/android-smoke.md](docs/android-smoke.md)                                                       |
| Manual QA                 | [docs/qa/](docs/qa/): test cases, smoke and regression suites, run reports                           |
| Shared product docs       | [../docs/](../docs/)                                                                                 |
