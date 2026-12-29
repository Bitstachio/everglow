# Mobile app

[The root map](../AGENTS.md) has the guides for every task. Run these from `mobile/` with pnpm 11.25.0.

## Check a change

```sh
pnpm run format:check && pnpm run lint
pnpm exec tsc --noEmit && pnpm exec tsc --noEmit -p scripts
pnpm test && pnpm test:integration
```

## Read before you…

- run the app: [README](README.md)
- change code: [Conventions](docs/code-conventions.md)
- add or restyle a control: [Shared UI](docs/code-conventions.md#components-shared-ui). Reuse what is in `components/ui/`
- add or change a bottom sheet: [Bottom sheets](docs/bottom-sheets.md)
- write or run tests: [Testing](docs/testing.md), and [E2E](docs/e2e.md) for a device
- look at a change, or take its pictures and videos: [Preview](docs/preview.md)

## Often forgotten

- Try a slow, lost and old answer, and large text: [the mistakes that keep coming back](../.context/repeat-mistakes.md).
- The preview is a browser. [What it can't show](docs/preview.md#what-it-cant-show) needs a phone.
