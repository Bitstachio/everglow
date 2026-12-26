# Mobile Code Conventions

This document is the entry point for how we write TypeScript and React Native code in the Everglow mobile app. Conventions are layered: global rules apply everywhere, area rules apply to specific folders, and topic docs cover feature structure, API usage, and forms.

**Reference implementation:** `features/profile/` for feature structure.

**Enforcement:** `mobile/eslint.config.js` encodes what can be automated. Run `pnpm lint` before opening a PR (lints `app/`, `components/`, `constants/`, `context/`, `features/`, `hooks/`, `i18n/`, `lib/`, `locales/`, and `providers/`). Use the [code review checklist](./code-review-checklist.md) for everything lint cannot judge.

## Topic docs

| Topic                                         | Doc                                                         |
| --------------------------------------------- | ----------------------------------------------------------- |
| Feature folder structure and layer boundaries | [Feature code organization](./feature-code-organization.md) |
| API client, React Query, feature `api/`       | [API](./api.md)                                             |
| API failures, translation table, interceptor  | [Exception handling](./exception-handling.md)               |
| Locale catalogs, i18next, device language     | [i18n](./i18n.md)                                           |
| Forms (React Hook Form + Zod)                 | [Forms](./forms.md)                                         |
| Custom SVG icons (`AppIcon`)                  | [Icons](./icons.md)                                         |
| Theme tokens, light/dark, NativeWind          | [Theme](./theme.md)                                         |
| Type, space, radius, tap targets              | [UI scale](./ui-scale.md)                                   |
| Component / hook tests (Jest + RNTL)          | [Testing](./testing.md)                                     |
| E2E tests (Maestro)                           | [E2E](./e2e.md)                                             |
| Mac smoke CI job (iOS, staging)               | [Mac smoke](./mac-smoke.md)                                 |
| PR review judgments                           | [Code review checklist](./code-review-checklist.md)         |
| Shared product / architecture                 | [Repo `docs/`](../../docs/)                                 |

## Convention hierarchy

```
┌─────────────────────────────────────────────────────────────────┐
│ 1. Codebase conventions (all app TS/TSX)                        │
│    Arrow functions, let/const, @/ imports, error handling       │
│    → This document, ESLint global rules                         │
├─────────────────────────────────────────────────────────────────┤
│ 2. Area conventions (folder-specific patterns)                  │
│    app/ routes, components/, context/, hooks/, lib/             │
│    → Sections below + targeted ESLint rules                     │
├─────────────────────────────────────────────────────────────────┤
│ 3. Topic conventions (as needed)                                │
│    Feature structure, API, forms, testing, E2E                  │
│    → feature-code-organization.md, api.md,                      │
│      exception-handling.md, forms.md,                           │
│      testing.md, e2e.md                                         │
├─────────────────────────────────────────────────────────────────┤
│ 4. Code review (human judgment)                                 │
│    Identifier naming quality, whether a screen is thin enough   │
│    → code-review-checklist.md                                   │
└─────────────────────────────────────────────────────────────────┘
```

Higher layers inherit lower layers. Feature code must follow codebase conventions **and** the topic docs that apply to the work.

## 1. Codebase conventions

These apply to every `.ts` and `.tsx` file under `app/`, `components/`, `context/`, `features/`, `hooks/`, `i18n/`, `lib/`, `locales/`, `providers/`, and `constants/`. Generated code under `lib/api/generated/` is excluded.

### Functions

Use arrow functions instead of the `function` keyword. Assign components, hooks, handlers, and helpers to `const` bindings.

```ts
// Preferred
export const AuthProvider = ({ children }: Props) => { ... };
export const useAuth = () => { ... };
const handleSave = () => { ... };
items.map((item) => item.id);

// Avoid
export function AuthProvider() { ... }
const handleSave = function () { ... };
items.map(function (item) { return item.id; });
```

Screens and route entry points may default-export a `const` component:

```ts
const ProfileScreen = () => { ... };
export default ProfileScreen;
```

### Variables

- Use `const` by default.
- Use `let` only when a binding is reassigned.
- Never use `var`.

### Comments

Comments explain **what the code is for** in the product, not which drawing they came from.

- Do **not** cite contact-sheet chapter or frame numbers in source comments, JSDoc, or test titles (`12.2`, `07.1`, “chapter 12”, …). The design HTML set is a working reference and will renumber; those indices become noise.
- Prefer durable wording: “Roll settings for an upcoming or open roll”, “Organizer envelope screen from Send the envelope”.
- Drawing numbers belong in Linear issues, PR descriptions, and chat — not in the codebase.
- `TODO`s state the missing behavior, not a frame id (“Wire the date editor”, not “TODO: 12.3”).

### File and folder names

Use **kebab-case** for source file and folder names under linted app directories. Export identifiers stay PascalCase (components, screens) or camelCase (hooks, helpers).

Keep component (and hook/screen) files **flat** under their layer folder by default. Do not ship an `index.tsx` as the component entry.

### Component logic and hooks

Components stay mostly presentational. Do **not** grow sophisticated logic in the component body (multi-step state, effects that orchestrate UI lifecycle, animation drivers, pickers with platform branching, etc.). Extract that into a hook first:

| Logic ownership                                    | Where it lives           | Layout                                                                           |
| -------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------- |
| Tied to one component (private presentation/state) | Next to that component   | Same-named folder: `component-name/component-name.tsx` + `use-component-name.ts` |
| Reused across unrelated UI surfaces                | `hooks/`                 | Flat file (e.g. `hooks/use-reduce-motion.ts`)                                    |
| Feature screen / form orchestration                | `features/<name>/hooks/` | Flat under `hooks/` (screen and form hooks — not component-private)              |

A folder that only wraps the component and its test must stay flat (`local/no-component-folder`). Use a same-named folder when colocating a private hook, util, or subcomponent.

| Kind        | File name                            | Export                                      |
| ----------- | ------------------------------------ | ------------------------------------------- |
| Screen      | `profile-screen.tsx`                 | `ProfileScreen` (default)                   |
| Component   | `edit-profile-modal.tsx`             | `EditProfileModal` (named)                  |
| Hook        | `use-profile-screen.ts`              | `useProfileScreen` (named)                  |
| Test        | `use-edit-profile-form.test.tsx`     | (mirrors the unit under test)               |
| Integration | `events-screen.integration.test.tsx` | (screen suite; see [Testing](./testing.md)) |
| Shared util | `axios-instance.ts`                  | camelCase named exports                     |

```ts
// Preferred — flat when the component is self-contained (JSX + trivial derived UI)
components / ui / button.tsx;
components / ui / button.test.tsx;
features / profile / components / edit - profile - modal.tsx;

// Preferred — extract private logic into a colocated hook (same-named folder)
components / ui / bottom - sheet / bottom - sheet.tsx;
components / ui / bottom - sheet / use - bottom - sheet.ts;
components / ui / bottom - sheet / bottom - sheet.test.tsx;
features / events / components / events - list - filters - sheet / events - list - filters - sheet.tsx;
features / events / components / events - list - filters - sheet / use - events - list - filters - sheet.ts;

// Avoid
components / ui / button / button.tsx; // only the component (+ test) — keep flat
components / ui / Button / Button.tsx;
components / ui / button / index.tsx;
components / ui / bottom - sheet / index.tsx;
// Avoid stuffing presentation lifecycle / multi-step state into the component body
```

Expo Router keeps its own path conventions in `app/`: `_layout.tsx`, `[id].tsx`, and route groups like `(tabs)/`. Those are allowed; do not rename them to force kebab-case. The flat-file rule does not apply under `app/`.

### Simplicity and smoothness

The app is simple and smooth: every tap answers at once, and nothing stutters while it scrolls or moves. When a change could be simpler or do less work, make it so before adding to it.

- **Keep state next to what it changes.** A tap renders the part that changes, not the screen. A calendar keeps the tapped day and hands it over when it is set (`DatePickerSheet`); a screen hook holds what the whole screen needs. Watch one form field, or only what you need from it (`useWatch` with `compute`), not every letter.
- **Don't build what isn't on screen.** Long lists use `FlatList` or `SectionList`. Other months, closed sheets, and later pages cost nothing until they come near.
- **Animate on the UI thread.** Use Reanimated shared values, or `useNativeDriver: true`. No `setState` for each frame of a scroll, drag, or animation.
- **Every tap answers at once.** The control changes, or shows progress, before any request or heavy work finishes.
- **Measure before optimizing.** Count renders with React's `Profiler` and say what changed in the PR. React Compiler already memoizes, so add `memo`, `useMemo`, or `useCallback` only where the count shows it helps. The compiler skips a component or hook that has `try … finally` in it; reset the state after the `catch` instead.

### Imports

Use the `@/` path alias for cross-folder imports:

```ts
import { Button } from "@/components/ui/button";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { useAuth } from "@/context/auth-context";
import { getErrorMessage } from "@/lib/api/errors";
import i18n from "@/i18n/instance";
```

Import the concrete file. **Do not use barrel `index.ts` / `index.tsx` re-exports**
in hand-written app code — not for components, hooks, `lib/`, `i18n/`, or
`locales/`. Name the entry (`button.tsx`, `instance.ts`, `messages.ts`) and
import that path.

When generating or scaffolding new modules, prefer the same rule: a folder may
hold several named files, but callers should import `@/…/concrete-file`, not
`@/…` via an `index` barrel. Aggregators that merge JSON catalogs (for example
`locales/en/messages.ts`) are still named files, not `index.ts`.

**Exception:** generated OpenAPI client code under `lib/api/generated/` may keep
whatever layout the generator emits (including `index.ts`). Do not hand-edit that
tree to add barrels elsewhere, and do not copy that pattern into app code.

Inside a feature module, use relative imports for files in the same feature (for
example, `../api/mutations`). See
[Feature code organization](./feature-code-organization.md#imports).

### Error handling

- API layer: the Axios interceptor normalizes failures via `toApiError`.
- UI layer: use `getErrorMessage(error, "Fallback message")` in mutation `onError` callbacks. Do not read `error.response?.data` or raw `error.message` in screens.
- Render crashes: the root layout's error boundaries. Do not catch those in a screen.

Full patterns: [Exception handling](./exception-handling.md).

### ESLint (global)

| Rule                        | What it enforces                                                               |
| --------------------------- | ------------------------------------------------------------------------------ |
| `func-style`                | No `function` declarations; use `const` + arrow                                |
| `prefer-arrow-callback`     | Arrow callbacks in `.map`, `.then`, etc.                                       |
| `no-restricted-syntax`      | No `function` expressions; use arrows                                          |
| `no-var`                    | `var` is forbidden                                                             |
| `prefer-const`              | Use `const` when a binding is never reassigned                                 |
| `local/kebab-case-filename` | Kebab-case filenames                                                           |
| `local/no-component-folder` | No `index` entries; no same-named folders that only wrap a component (+ tests) |
| `local/no-stylesheet`       | No React Native `StyleSheet` (use NativeWind)                                  |

Styling: prefer NativeWind `className` and theme tokens. Do not use `StyleSheet` — see [Theme](./theme.md#no-stylesheet). For conditional or composed class lists, use `cn` from `@/lib/cn` — see [Theme](./theme.md#conditional-classname). Do not add new array + `.filter(Boolean).join(" ")` className builders.

### `app/`: Expo Router routes

- Routes are thin entry points. Re-export feature screens; do not embed feature business logic.
- Layout files, param parsing, and navigation guards may live here.
- Prefer the profile route pattern:

```ts
export { default } from "@/features/profile/screens/profile-screen";
```

ESLint blocks imports of feature `hooks/`, `components/`, and `api/` (legacy `app/events/**` is exempt until refactor).

### `components/`: shared UI

Shared controls live in `@/components/ui/`. Search that folder before adding a button, chip, row, sheet chrome, or icon treatment. If the same control already exists, use it and pass copy, `testID`, and callbacks as props.

A control belongs in `@/components/ui/` when another screen could use the same look for the same job, even if only one screen needs it today. `FilterButton` is one control: home and the event gallery both pass their own label, and `iconOnly` leaves the word out where a row has little room. Do not add `HomeEventsFilterButton` or `GalleryFilterButton` that only bind those strings.

Feature `components/` is for composition that only that feature has: an event card, a gallery section header, a filter sheet whose options are that list's. That composition should still render the shared control, not redraw it.

Same action, same icon. Filter is the funnel everywhere. Do not pick a nearby glyph because one mock drew something else.

- Prefer named exports.
- No feature-specific copy, queries, or business logic in a shared control. The caller passes strings.
- Keep bodies presentational; extract non-trivial UI logic into a colocated or shared hook ([Component logic and hooks](#component-logic-and-hooks)).

Do not extract a shared component for a one-off arrangement. A header that places a title beside `FilterButton` stays in the feature. Only the button is shared.

### `context/`: app-wide React context

- Global state providers (`AuthProvider`, etc.).
- Must not import from `@/features/*` (enforced by ESLint).

### `hooks/`: app-wide hooks

- Cross-feature hooks (for example, `useReduceMotion`).
- A finished request that goes back, opens a screen or shows an alert does it through `useWhenInFront`: never after the
  screen was left, and only on the way back when another screen, such as one from a notification, covers it.
- Feature screen and form hooks belong in `features/<name>/hooks/`, not here.
- Hooks private to one UI component belong next to that component (same-named folder), not here. See [Component logic and hooks](#component-logic-and-hooks).
- A list that can be pulled to refresh takes `refreshing` and `onRefresh` from `usePullRefresh`, never from a query's `isRefetching`: the spinner moves the list down, so it may only show for a pull.

### `lib/`: shared utilities and API client

Shared client layout, envelope unwrapping, and React Query defaults: [API](./api.md).

Wrap generated SDK calls in feature `api/` hooks; do not call the SDK from screens or presentational components.

### `providers/`

App-level providers (for example, `QueryProvider`) wired in `app/_layout.tsx`.

## 3. Feature module conventions

Feature modules live under `features/<name>/` with layers: `screens/`, `hooks/`, `components/`, `api/`, `types.ts`, and optional `utils.ts`.

**Full guide:** [Feature code organization](./feature-code-organization.md)

Summary of what ESLint adds on top of codebase conventions:

| Rule                      | Scope                       | What it enforces                                           |
| ------------------------- | --------------------------- | ---------------------------------------------------------- |
| Feature self-imports      | `features/<name>/**`        | Relative imports inside the same feature                   |
| Presentational components | `features/**/components/**` | No `api/`, hooks, React Query, or SDK; named exports only  |
| Thin screens              | `features/**/screens/**`    | No `api/`, React Query, SDK, or `Alert`; use a screen hook |
| Screen hooks              | `features/**/hooks/**`      | No SDK, screens, or components; named exports only         |
| API hooks                 | `features/**/api/**`        | Named exports only                                         |

Legacy exemptions (`features/events/**` screens via `legacyFeatureNames`, and `app/events/**`) exist so old code keeps passing lint until refactored to match `features/profile/` and NativeWind.

## 4. Code review

Lint covers filename case and many structure rules. It cannot cover identifier naming quality, whether a mutation invalidates the right keys, or how thin a screen really is. Use the [code review checklist](./code-review-checklist.md) during PR review.

## Quick reference

| I am writing…              | Follow                                                      |
| -------------------------- | ----------------------------------------------------------- |
| Any TS/TSX file            | Codebase conventions (this doc)                             |
| A route in `app/`          | Area: `app/` + codebase                                     |
| Shared UI in `components/` | Area: `components/` + codebase                              |
| A new feature              | [Feature code organization](./feature-code-organization.md) |
| Feature API / React Query  | [API](./api.md)                                             |
| API failures / user copy   | [Exception handling](./exception-handling.md)               |
| A form                     | [Forms](./forms.md)                                         |
| Screen / component layout  | [UI scale](./ui-scale.md) + [Theme](./theme.md)             |
| Component / hook tests     | [Testing](./testing.md)                                     |
| Mobile E2E / Maestro       | [E2E](./e2e.md)                                             |
| Reviewing a PR             | Checklist + `pnpm lint`                                     |

## Migrating legacy code

When refactoring `events`, gallery, or other pre-profile code:

1. Match `features/profile/` structure and patterns.
2. Convert `function` declarations to arrow `const` bindings.
3. Keep file and folder names kebab-case (`local/kebab-case-filename`). Prefer flat component files; extract non-trivial component logic into a hook and colocate it in a same-named folder when private (`local/no-component-folder`).
4. Remove the relevant ESLint legacy exemptions in the same PR.
