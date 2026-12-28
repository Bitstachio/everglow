# Mobile Code Review Checklist

ESLint catches codebase conventions (arrow functions, `let`/`const`), kebab-case filenames, and feature import boundaries. It cannot judge identifier naming quality, API usage patterns, or whether a screen is "thin enough." Use this checklist during code review for anything ESLint does not cover.

**Reference:** `features/profile/` is the model for all new feature work. `features/events/` and photos/gallery code are legacy; review new PRs against profile, not those areas.

See also:

- [Code conventions](./code-conventions.md): convention hierarchy and codebase-wide rules
- [Feature code organization](./feature-code-organization.md): feature folder structure and layer boundaries
- [API](./api.md): client, React Query, feature `api/` hooks
- [Exception handling](./exception-handling.md): interceptor, translation table, UI display
- [Forms](./forms.md): React Hook Form + Zod
- [Theme](./theme.md): color tokens, NativeWind, no StyleSheet
- [UI scale](./ui-scale.md): type, spacing, radius, tap targets
- [Bottom sheets](./bottom-sheets.md): action, confirm, and task kinds
- [Testing](./testing.md): Jest + React Native Testing Library
- [E2E](./e2e.md): Maestro setup and flows under `.maestro/`
- [Smoke tests](./smoke-tests.md): the CI jobs that run the smoke flows against staging on iOS and Android
- `mobile/eslint.config.js`: what lint enforces automatically

## Codebase conventions

ESLint enforces these globally. Still verify in review:

- [ ] Arrow functions (`const fn = () => {}`), not `function` keyword
- [ ] `const` by default; `let` only when reassigned; no `var`
- [ ] Cross-folder imports use `@/` alias
- [ ] UI errors use `getErrorMessage`, not raw Axios shapes
- [ ] No new `StyleSheet` usage — NativeWind `className` + theme tokens ([Theme](./theme.md))
- [ ] Conditional / composed `className` lists use `cn` from `@/lib/cn` — no new array + `.filter(Boolean).join(" ")` ([Theme](./theme.md#conditional-classname))
- [ ] Spacing, type, radius, and tap targets follow [UI scale](./ui-scale.md) (16px gutters, `h-12` controls, pinned page-level actions, no arbitrary px)
- [ ] Comments, JSDoc, and test titles describe behavior — no contact-sheet chapter/frame numbers (`12.2`, `07.1`, …); see [Comments](./code-conventions.md#comments)

## Simplicity and smoothness

- [ ] A tap renders only what it changes and answers at once, nothing off screen is built, and animations run on the UI thread; an optimization comes with its render counts ([Simplicity and smoothness](./code-conventions.md#simplicity-and-smoothness))

## Design

- [ ] A new or restyled screen was put side by side with its drawing, and the PR names each difference that is on purpose

## Feature structure

- [ ] New work follows the profile feature layout: `screens/`, `hooks/`, `components/`, `api/`, and `types.ts`
- [ ] Feature folder name is kebab-case or a single lowercase word (`profile`, `event-invites`)
- [ ] Screen files live in `screens/` and use kebab-case ending in `-screen.tsx` (`profile-screen.tsx`)
- [ ] A control that another screen would use the same way lives in `@/components/ui/`, including on its first use. Feature `components/` is for this feature's arrangement, not a wrapper that only binds strings ([Shared UI](./code-conventions.md#components-shared-ui))
- [ ] The same action uses the existing control and its icon. No second Filter, Back, or Share treatment
- [ ] Pure helpers shared across the feature belong in `utils.ts`, not duplicated in hooks or screens
- [ ] Legacy `component/` folders are not introduced in new features (use `components/`)

## Naming

- [ ] Files and folders use kebab-case (`local/kebab-case-filename`)
- [ ] Component/hook/screen files stay flat by default; same-named folders only when colocating a private hook/util (not just a test). No `index.tsx` component entries (`local/no-component-folder`)
- [ ] No new hand-written `index.ts` / `index.tsx` barrels — import concrete files (generated `lib/api/generated/` is the exception; see [Imports](./code-conventions.md#imports))
- [ ] Non-trivial component logic is extracted to a hook — not left in the component body ([Component logic and hooks](./code-conventions.md#component-logic-and-hooks))
- [ ] Component-private hooks colocate in a same-named folder next to the component; general-purpose shared hooks go in `hooks/`; screen/form hooks stay in `features/<name>/hooks/`
- [ ] Screen hook symbol is `use<ScreenName>` in a kebab-case file (`use-profile-screen.ts` → `useProfileScreen`)
- [ ] Export identifiers match their role (PascalCase components/screens, camelCase hooks); file names are kebab-case
- [ ] API key factories and mutation hooks follow [API naming](./api.md#naming)

## Functions

Covered by global ESLint rules. No extra checklist items unless fixing legacy code.

## Exports

ESLint enforces named exports in hooks, components, and `api/`. Screens are the exception.

- [ ] Screens use a **default export**
- [ ] Hooks, components, API hooks, and key factories use **named exports**
- [ ] App route files re-export the screen default, not a named screen export

## Screens (`features/**/screens/`)

ESLint blocks direct `api/`, SDK, React Query, and `Alert` imports. Still check:

- [ ] Screen delegates state, handlers, and side effects to a screen hook
- [ ] Screen is mostly layout and composition: shared UI, feature components, styles
- [ ] No inline business logic (payload building, conditional API calls, confirm flows)
- [ ] No navigation side effects beyond what the hook exposes as handlers
- [ ] No `useEffect` chains that fetch data or run mutations (belongs in hook or `api/`)

## Screen hooks (`features/**/hooks/`)

- [ ] One hook per screen, returning a flat object of values and handlers
- [ ] Local UI state (modals, form fields, toggles) lives here
- [ ] Calls feature `api/` hooks for queries and mutations, not the generated SDK
- [ ] Reads app-wide state from `@/context` when needed (`useAuth`), not by duplicating fetches
- [ ] User confirmations (`Alert.alert`) and mutation `onError` / `onSuccess` UI feedback live here
- [ ] Imports types from `../types`, not from `@/lib/api/generated`

## Components (`features/**/components/` and `@/components/ui/`)

ESLint blocks feature `api/`, feature `hooks/`, React Query, and SDK imports from feature components. Still check:

- [ ] Component is presentational: data and callbacks come from props (or a colocated private hook for UI-only state)
- [ ] No sophisticated logic left in the component body — extract to a hook; colocate if component-private, or place in `hooks/` / feature `hooks/` when shared appropriately
- [ ] No `useEffect` that fetches or mutates data
- [ ] No ad hoc service modules for server calls (wrap generated SDK usage in feature `api/` first)
- [ ] Composes `@/components/ui` controls instead of reimplementing a button, filter, input, or row that already exists
- [ ] Feature-local types used only in one file stay in that file; shared types move to `types.ts` or a shared types module

## API layer (`features/**/api/`)

See [API](./api.md) for the full checklist. Spot-check in review:

- [ ] Server calls live in `api/` with `throwOnError`, `unwrapEnvelope`, and key-factory cache updates
- [ ] Screens and components do not call the generated SDK

## Types (`features/**/types.ts`)

- [ ] DTOs are re-exported from `@/lib/api/generated`, not copied or redefined
- [ ] Only types the feature actually uses are exported
- [ ] UI-only types live in the owning hook or component unless shared across the feature
- [ ] Form value types come from `z.infer` in the form hook (see [Forms](./forms.md))

## App routes (`app/`)

ESLint blocks imports of feature hooks, components, and `api/` (except legacy `app/events/**`). Still check:

- [ ] Route file is a thin entry point, ideally a one-line re-export:

```ts
export { default } from "@/features/profile/screens/profile-screen";
```

- [ ] Layout, param parsing, and navigation guards are the only logic that stays in `app/`
- [ ] No feature business logic, forms, or data fetching in route files

## Error handling

See [Exception handling](./exception-handling.md).

- [ ] UI-facing mutation errors use `getErrorMessage(error, "Fallback message")`
- [ ] New API error codes have user-facing copy in the matching `locales/en/errors/` JSON file
- [ ] New user-facing UI copy goes through i18n (`useTranslation` / `i18n.t`), not hardcoded English in screens or shared UI defaults — see [i18n](./i18n.md)
- [ ] Feature code does not re-parse Axios shapes in screens

## Imports

ESLint enforces relative imports inside a feature and blocks some cross-layer imports. Still check:

- [ ] Cross-feature imports use `@/features/<other-feature>/...` and are intentional (prefer shared `lib/` or `@/components/` when coupling is not needed)
- [ ] App-wide imports use the `@/` alias (`@/components/ui`, `@/context`, `@/lib`)
- [ ] `context/` does not import from `@/features/*` (enforced by lint, but worth confirming in review)

## React Query and cache

See [API](./api.md). Spot-check:

- [ ] `keys.ts` defines an `all` root key; mutations update or invalidate through that factory
- [ ] Do not override default `staleTime` / refetch / [retry](./exception-handling.md#reads-that-are-tried-again) behavior without a reason

## Shared infrastructure

- [ ] No hand-edits under `lib/api/generated/` (regenerate with `pnpm openapi:generate`)
- [ ] New endpoints are consumed through feature `api/` wrappers, not ad hoc Axios calls
- [ ] Global hooks stay in `hooks/`; feature screen/form hooks stay in `features/<name>/hooks/`; component-private hooks colocate with their component in a same-named folder

## Legacy code (events UI)

Legacy areas are exempt from some ESLint rules so existing code keeps passing. They are not references for new work.

- [ ] New features match `features/profile/`, not older `features/events/` screen/component patterns
- [ ] New code does not introduce `component/` folders, screen logic, or SDK calls from UI layers
- [ ] Legacy refactors move toward the profile pattern and remove ESLint exemptions in the same PR

## Quick review flow

1. Run `pnpm lint` and fix automated violations first.
2. Confirm the feature folder layout and naming match the profile reference.
3. Trace data flow: route → screen → hook → `api/` → generated SDK.
4. For API work, check [API](./api.md); for forms, check [Forms](./forms.md).
5. Skim screens and components for logic that slipped past import rules (effects, service calls, inline fetches).
