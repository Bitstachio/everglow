# Testing

This document covers **unit/component** and **screen-integration** tests in the Everglow mobile app (Jest + React Native Testing Library). Device E2E flows are separate: [E2E (Maestro)](./e2e.md).

**Convention hierarchy:** Tests follow [codebase conventions](./code-conventions.md). Form-specific patterns (probes, `.tsx` harnesses) are in [Forms](./forms.md#testing).

## Layers at a glance

| Layer              | Where                                 | Naming                     | Runner                  | Timeout / workers                        |
| ------------------ | ------------------------------------- | -------------------------- | ----------------------- | ---------------------------------------- |
| Unit / component   | Colocated next to the file under test | `*.test.ts` / `*.test.tsx` | `pnpm test`             | Jest default 5s; parallel workers        |
| Screen integration | Colocated next to the screen          | `*.integration.test.tsx`   | `pnpm test:integration` | 15s; `maxWorkers: 2`                     |
| E2E (Maestro)      | `.maestro/`                           | Maestro flows              | `pnpm test:e2e`         | Device / simulator — see [E2E](./e2e.md) |

Filename is the gate: future screen-integration suites must be named `*.integration.test.tsx` so `pnpm test` ignores them and `pnpm test:integration` picks them up. Do not use the API’s `*.integration.spec.ts` naming here.

Form-hook probes (`use-*-form.test.tsx`) are shallow RHF unit tests and stay under `pnpm test`.

## Stack

| Tool                                   | Role                                             |
| -------------------------------------- | ------------------------------------------------ |
| Jest (`pnpm test`)                     | Unit and component test runner                   |
| Jest (`pnpm test:integration`)         | Screen-integration suites                        |
| `@testing-library/react-native` (RNTL) | Render, query, and interact with React Native UI |

Place `*.test.ts` / `*.test.tsx` next to the file under test (for example, `edit-profile-modal.test.tsx` beside `edit-profile-modal.tsx`). Screen-integration files sit beside the screen they mount (for example, `events-screen.integration.test.tsx` beside `events-screen.tsx`).

## React Native Testing Library

This project uses `@testing-library/react-native`. Its APIs and testing conventions can differ from training data (including older RNTL or web Testing Library habits).

Before writing or changing RNTL tests, read the package guides under `node_modules/@testing-library/react-native/docs/`, starting with:

`node_modules/@testing-library/react-native/docs/guides/llm-guidelines.md`

Prefer those docs over stale assumptions, and follow deprecation notices.

Prefer `userEvent.paste` over `userEvent.type` when filling inputs for value-based assertions (submit, trim, validation, retry). Keep `press` as-is. `--runInBand` remains the debug path for worker contention.

Components that call `useTranslation` must render under the app i18n instance. Prefer
[`testing/render.tsx`](../testing/render.tsx) (`renderWithI18n`) over bare `render`. Shared
UI defaults that call `i18n.t` on the singleton do not need a provider. See [i18n](./i18n.md).

## Scripts

```sh
pnpm test              # unit / component (default 5s timeout)
pnpm test:watch        # unit watch mode
pnpm test:coverage     # unit + coverage
pnpm test:integration  # screen-integration only (15s, maxWorkers: 2)
```

CI runs `pnpm test --maxWorkers=2 --coverage` and `pnpm test:integration --coverage` in two jobs side by side, and posts one sticky "Mobile: how much code the tests run" comment on the PR with a column per suite. See `.github/workflows/ci.yml`. A third job runs the smoke tests' flows [in Chrome](./smoke-tests.md#try-it-in-chrome-first), and does not block a merge yet. The [smoke tests](./smoke-tests.md) themselves run on iOS and Android every night, and on pull requests labelled `ios-smoke` or `android-smoke`.

Both suites measure the same files, set once in `jest.coverage.js`: the app's own source under `app`, `components`, `constants`, `context`, `features`, `hooks`, `i18n`, `lib`, `locales`, `providers` and `theme`, excluding tests, `testing/` fixtures and the generated API client. Reports land in `coverage/unit` and `coverage/integration`.

Unit hang detection stays at Jest’s default 5s (`jest.config.js`). Screen-integration uses 15s in `jest.integration.config.js`. If a unit test times out under load, re-run with `--runInBand` rather than raising the unit timeout:

```sh
pnpm test --runInBand
pnpm test:integration --runInBand
```

For Maestro device tests, see [E2E](./e2e.md).

## Events page

Run the Events unit/component suites and the screen-integration suite from `mobile/`:

```sh
pnpm test -- features/events
pnpm test:integration -- features/events/screens/events-screen.integration.test.tsx
```

The screen integration suite renders the real `EventsScreen`, child components, form hooks,
validation, and React Query provider. It replaces the generated SDK calls and native boundaries
(camera, QR rendering, clipboard/share/alerts, safe-area insets, and navigation). These tests do
not require an API server or device and do not verify HTTP transport or native camera rendering.

Coverage includes loading/empty/populated states, opening the scanner, creator-only sharing,
navigation, refresh and focus refetching, fetch failures, and account-specific caches. API hook tests additionally verify
cancellation, envelope handling, and successful/failed mutation cache invalidation.

`testing/native-mocks.tsx` keeps feature components real. Its refresh-control mock preserves props
because React Native's default Jest mock discards them; native refresh and barcode events use
`fireEvent`, while ordinary interactions use `userEvent`. It also loads Gesture Handler's Jest
setup and the worklets stand-in, so Reanimated runs on the JS thread and the frame viewer's
gestures can be driven with `fireGestureHandler` and `getByGestureTestId` from
`react-native-gesture-handler/jest-utils`. Use fake timers and advance them once after render so
the pager's UI-thread reactions start, and again after a gesture so its springs settle.

The photo filter's upload dates are picked in the app's own calendar, so `gallery-filters-sheet.test.tsx`
taps its days like any other button; only the clock is faked.

Create, detail and join routes are separate from this page; this suite tests navigation to those routes.

## Join (chapter 06)

```sh
pnpm test:integration -- features/events/screens/join-scan-screen.integration.test.tsx features/events/screens/join-invite-screen.integration.test.tsx
```

The scanner suite fires native barcode events at the mocked camera and stubs the clipboard and
Settings. The envelope suite renders every preview state (06.4–06.13) from the generated SDK's
mocked responses, joins, and unblocks the organizer before joining.
Device E2E coverage remains a separate follow-up.

## New roll (chapter 04)

Run the new-roll unit and screen-integration suites from `mobile/`:

```sh
pnpm test -- features/events/lib/new-event features/events/hooks/use-new-event features/events/api features/events/components/event-invite features/events/components/date-picker-card
pnpm test:integration -- features/events/screens/new-event-screen.integration.test.tsx
```

The integration suite renders the real screen, form, hooks and React Query, with the film on offer
from a mocked `GET /users/me/limits`. Only the generated SDK, navigation and the keyboard's show and
hide events are replaced, and only `Date` is faked, so labels such as "Tonight · 20:00" are stable.
It covers the default day and film, picking a day in the calendar, the days the API allows,
lengths without a name, the guest line, a failed create, and limits that fail to load. The first
frame goes through the photo picker, the on-device crop and the byte upload, which are mocked at
their native boundaries; the suite checks the cover is minted and confirmed for the new roll, and
that the roll still loads when the cover doesn't take, then opens on the organizer's envelope
(`/events/[id]/invite?ready=1`). The envelope suite checks that closing it goes on to the roll.

Leaving is asked about through React Navigation's `usePreventRemove`, which the suite replaces so a
test can play the moment the screen is about to go: an empty roll goes at once, one with a name or
a first frame shows the "Throw this roll away?" slip, and a loaded roll goes without asking. The
plan-limit screen shows the open events as cards instead of the form when
`GET /users/me/limits` says every slot the plan allows is running, and after a create refused with
`ACTIVE_EVENT_LIMIT_REACHED`. Tapping a card opens that event.

The form-hook probe covers the payload (trimming, the optional line, the plan's default film, and a
plan that never closes), validation, and retrying after a failure. Date helpers have their own unit
tests in `features/events/lib/new-event.test.ts`.
