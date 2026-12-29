# Feature Code Organization

This document describes **feature folder structure and layer boundaries** in the Everglow mobile app: what lives where, what each layer may do, and how routes wire in.

It does not define how to call the API, build forms, or write TypeScript style. Those have their own docs.

**Convention hierarchy:** Feature modules follow [codebase conventions](./code-conventions.md) plus the structural rules in this document.

**Reference implementation:** `features/profile/` is the only feature module that follows this structure today. Copy that layout when building new features.

**Legacy code:** parts of `features/events/` (screens, components, and some StyleSheet usage) still predate this structure and will be heavily refactored. Do not use them as examples for new features. Event server calls already live under `features/events/api/`. ESLint exempts legacy paths where old code would fail; see [ESLint enforcement](#eslint-enforcement).

```
mobile/
├── app/                          # Expo Router routes (thin entry points)
├── features/
│   └── <feature-name>/           # Self-contained feature modules
│       ├── screens/
│       ├── hooks/
│       ├── components/
│       ├── api/
│       ├── types.ts
│       └── utils.ts              # optional
├── components/                   # Shared UI primitives
├── context/                      # App-wide React context
├── hooks/                        # App-wide hooks
└── lib/                          # Shared utilities and API client
```

## Reference: profile feature

```
features/profile/
├── screens/
│   └── account-settings-screen.tsx
├── hooks/
│   ├── use-profile-screen.ts
│   ├── use-edit-profile-form.ts
│   └── use-edit-profile-form.test.tsx
├── components/
│   └── edit-profile-modal.tsx
├── api/
│   ├── keys.ts
│   └── mutations.ts
└── types.ts
```

Form conventions (React Hook Form + Zod): [Forms](./forms.md).

## Layer responsibilities

### `screens/`

Top-level screen components. A screen should:

- Compose feature components and shared UI from `@/components/ui`
- Delegate state, side effects, and business logic to a screen hook
- Own layout and styling for the screen shell
- Default-export the screen component

Keep screens thin. If you find yourself writing `Alert.alert`, mutation calls, or complex state logic in a screen, move that into the screen hook.

**Example:** `ProfileScreen` calls `useProfileScreen()` and passes the returned values and handlers into `EditProfileModal`.

### `hooks/`

Screen-level hooks named `use<ScreenName>`. A screen hook should:

- Own local UI state (modals, toggles, loading flags)
- Call feature API hooks from `api/`
- Read app-wide state from `@/context` when needed (for example, `useAuth`)
- Handle user actions (confirm dialogs, navigation triggers, orchestration)
- Return everything the screen needs as a flat object

Export hooks as named exports. Additional named hooks for the same feature (for example, a form hook) also live in `hooks/`.

**Example:** `useProfileScreen` manages the sign-out slip and where each row leads. Profile edit submit lives in `useEditProfileForm` (see [Forms](./forms.md)).

### `components/`

Feature-specific UI pieces used by one or more screens in the same feature. A component should:

- Be mostly presentational: receive data and callbacks via props
- Not call the API directly
- Use a shared control from `@/components/ui` when one already matches the job. Do not wrap it in a feature component that only fills in this feature's strings. See [Shared UI](./code-conventions.md#components-shared-ui).
- Export as named exports

Do **not** add sophisticated logic to the component body (presentation lifecycle, multi-step local state + effects, platform-specific orchestration). Extract it into a hook:

- **Component-private** → same-named folder next to the component (`photo-viewer/use-photo-pager.ts`). Import relatively (`./use-…`). Do not put these in `features/<name>/hooks/` (that folder is for screen/form hooks; ESLint also blocks components from importing it).
- **Reusable across features** → app-wide `hooks/` (for example, `useReduceMotion`).
- **Screen/form orchestration** → `features/<name>/hooks/` and pass results down as props.

Keep the component file flat when it is only JSX plus trivial derived UI. See [Code conventions: Component logic and hooks](./code-conventions.md#component-logic-and-hooks).

Place a component in `components/` when the arrangement is this feature's (a section header, a card, a sheet of this list's options). Place the control itself in `@/components/ui/` when another screen would want the same look for the same job. Reuse that control on the first screen; do not wait for a second copy.

**Example:** `EditProfileModal` receives its data and handlers from the screen hook via props. `PhotoViewer` keeps its paging and gesture state in colocated hooks (`usePhotoViewer`, `usePhotoPager`).

### `api/`

All server communication for the feature lives here. Typical files: `keys.ts`, `queries.ts`, `mutations.ts`. Conventions for those files are in [API](./api.md).

### `types.ts`

Re-export only the types the feature needs from `@/lib/api/generated`. Do not duplicate DTO definitions.

Add feature-local types (UI enums, props shared across files) in the hook or component file that owns them, unless multiple files in the feature need the same type.

### `utils.ts` (optional)

Pure helper functions with no React or API dependencies. Add only when logic is shared across multiple files in the feature.

## Routing (`app/`)

Expo Router files in `app/` are thin entry points. They should re-export the feature screen, not contain feature logic.

```ts
// app/account-settings.tsx
export { default } from "@/features/profile/screens/account-settings-screen";
```

Route-specific params, layouts, and navigation guards can live in `app/`, but screens and business logic belong in `features/`.

## Account Settings

`app/account-settings.tsx` re-exports `screens/account-settings-screen.tsx`. The root stack provides the title and Back control. The screen composes profile editing, security and legal sections, and logout. Delete account opens its own screen (`/delete-account`, 14.11), which asks for the photo policy, lists what happens to each roll the person started or is alone on, asks once more in a confirm sheet, and signs out onto `/account-deleted` (14.12) once the API has deleted the account. An account with `suspendedAt` lands on `/account-suspended` (14.13) at launch, after sign-in, or as soon as a request answers `ACCOUNT_SUSPENDED`; from there it can only sign out or delete itself. Tapping the profile photo opens a menu to take a photo, choose one from the library, or remove the current one (see [Profile photo](#profile-photo)). Change Password is available for Auth0 database identities (`auth0|…`): the app mints a ticket from `POST /users/me/password-change-ticket`, opens Auth0's hosted page in the system auth browser, and, if credentials die afterward, ends the session through the auth context (`endExpiredSession`) the way a 401 does, which also clears the cached account. For Apple and Google identities the Password row names the provider and opens nothing; there is no Everglow password to change. Signed-out password reset is Auth0 Universal Login’s own link (opened by Log In); the app does not duplicate it on the home screen (see [Credential changes](../../docs/credential-changes.md)). Profile email edits do not change the Auth0 sign-in email.

## Shared folders outside `features/`

| Location         | Role                                                                                                                                                                    |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `components/ui/` | Shared controls (`Button`, `FilterButton`, `RuledInput`, …). Search here before drawing a new one. Private component hooks colocate in a same-named folder when needed. |
| `hooks/`         | Cross-feature hooks (for example, `useReduceMotion`). Not for hooks owned by a single UI component.                                                                     |
| `context/`       | Global state (for example, `AuthProvider` / `useAuth`)                                                                                                                  |
| `lib/`           | Shared utilities and the API client                                                                                                                                     |
| `providers/`     | App-level providers wired in `app/_layout.tsx`                                                                                                                          |
| `modules/`       | Native code of our own, as local Expo modules; `expo prebuild` links them by themselves (for example, `network-timeouts`)                                               |

Feature hooks may depend on app-wide context. Avoid the reverse: context should not import from `features/`.

## Naming

File and folder names are kebab-case. Export identifiers keep React conventions (PascalCase components/screens, camelCase hooks). Prefer flat component files; when a component needs a private hook or util, use a same-named folder and colocate it (not just a test). See [Code conventions: File and folder names](./code-conventions.md#file-and-folder-names) and [Component logic and hooks](./code-conventions.md#component-logic-and-hooks).

| Item           | File / folder                                           | Export / symbol            |
| -------------- | ------------------------------------------------------- | -------------------------- |
| Feature folder | `profile`, `event-invites`                              | —                          |
| Screen file    | `profile-screen.tsx`                                    | `ProfileScreen` (default)  |
| Screen hook    | `use-profile-screen.ts`                                 | `useProfileScreen` (named) |
| Component file | `edit-profile-modal.tsx`                                | `EditProfileModal` (named) |
| Colocated UI   | `bottom-sheet/bottom-sheet.tsx` + `use-bottom-sheet.ts` | `BottomSheet` (named)      |

## Imports

Use the `@/` path alias for cross-folder imports. Use relative imports only for files within the same feature (for example, `../api/mutations`). See [Code conventions: Imports](./code-conventions.md#imports).

## Exports

- Screens: default export
- Hooks, components, API hooks, keys: named exports

## Adding a new feature

1. Create `features/<name>/` with `screens/`, `hooks/`, `components/`, and `api/` as needed
2. Add `types.ts` with re-exports from `@/lib/api/generated`
3. Implement `use<Screen>Screen` hook with state and handlers
4. Build the screen as a thin composition layer
5. Wire the route in `app/` as a one-line re-export

## ESLint enforcement

`mobile/eslint.config.js` layers rules on top of each other. Run `pnpm lint` locally and in CI to catch violations early. The script runs ESLint across all app source folders (not only `app/` and `components/`). See [Code conventions](./code-conventions.md) for the full hierarchy.

### Codebase rules (all linted source)

| Rule                        | Scope                                                                                        | What it enforces                                                               |
| --------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Arrow functions             | `app/`, `components/`, `context/`, `features/`, `hooks/`, `lib/`, `providers/`, `constants/` | No `function` declarations or expressions                                      |
| `no-var` / `prefer-const`   | Same                                                                                         | `let`/`const` only; prefer `const`                                             |
| `local/kebab-case-filename` | Same                                                                                         | Kebab-case filenames                                                           |
| `local/no-component-folder` | Same (skips `app/`)                                                                          | No `index` entries; no same-named folders that only wrap a component (+ tests) |

### Feature rules (additional)

| Rule                      | Scope                                    | What it enforces                                                                      |
| ------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------- |
| Feature self-imports      | `features/<name>/**`                     | Import files inside the same feature with relative paths, not `@/features/<name>/...` |
| Presentational components | `features/**/components/**`              | No `api/`, hooks, React Query, or generated SDK imports; named exports only           |
| Thin screens              | `features/**/screens/**`                 | No `api/`, React Query, generated SDK, or `Alert` imports (use a screen hook)         |
| Screen hooks              | `features/**/hooks/**`                   | No generated SDK, screens, or components; named exports only                          |
| API hooks                 | `features/**/api/**`                     | Named exports only                                                                    |
| Context boundary          | `context/**`                             | No imports from `@/features/*`                                                        |
| Thin app routes           | `app/**` (except legacy `app/events/**`) | Routes may import feature screens only, not hooks, components, or `api/`              |

Layer rules target the profile pattern (`components/`, screen hooks, thin routes). Legacy exemptions exist only so old code keeps passing lint until refactor:

| Legacy path                  | ESLint exemption                                   |
| ---------------------------- | -------------------------------------------------- |
| `features/events/**` screens | Thin-screen rules (listed in `legacyFeatureNames`) |
| `app/events/**`              | Thin-route rules                                   |

Photos/gallery has no `features/` module yet and is not part of this structure.

### Not enforced by ESLint

Lint cannot cover identifier naming quality or how thin a screen really is. Use the [code review checklist](./code-review-checklist.md) during review for everything ESLint misses.

## Migrating legacy code

When refactoring `events`, gallery, or other pre-profile code, match `features/profile/` and remove the relevant ESLint exemptions (`legacyFeatureNames`, `legacyAppRoutePaths`) in the same PR.

## Display name editing

The Display Name row opens the protected `/edit-display-name` route. Its
form validates and trims the name, submits only `name` through the existing
profile mutation, and returns to the previous screen after success. Save
stays pinned above the safe area; failures keep the draft available for
retry. The email action continues to use the existing profile modal.

## Profile photo

Every place that asks for a photo (the profile photo in onboarding and in
account settings, the new event's cover and the cover in event settings) uses
`usePickPhoto` (`hooks/use-pick-photo.ts`) for the take / choose / remove menu,
the camera's permission and the system picker. A screen with the menu draws it
with `PhotoMenuSheet` (`components/photo-menu-sheet.tsx`), which asks before a
saved photo is removed. The photo is framed in `PhotoCropModal`
(`components/photo-crop-modal.tsx`): a round window for the profile photo, a
16:9 one for a cover. The system picker never crops; iOS's editor only crops
square.

Choosing from Photos never asks for access: the system's picker runs outside
the app and hands over only what the person picks. The camera and saving to
Photos do need permission, and both show a refusal with `useAccessAlert`
(`hooks/use-access-alert.ts`), which names what is off and offers Open
Settings.

Both this and adding photos to an event open Photos through `pickFromPhotos`
(`lib/pick-from-photos.ts`). When the phone can't hand a photo over, most often
one only in iCloud on a bad connection, its error says so in plain words. iCloud
is named on iOS only.

`useChangeAvatar` owns the account settings flow: pick or take a photo, frame
it in the round crop, then `prepareAvatarImage` hands it to the shared
`prepareImage` (`lib/prepare-image.ts`), which cuts out the framed square,
downscales to 640px and re-encodes as JPEG. Onboarding's photo step does the
same on its own screen (`useOnboardingPhotoScreen`). Re-encoding is what makes HEIC
from the camera roll work, since the API only accepts JPEG, PNG and WebP up to
5 MB. The upload goes through `uploadImage` (`lib/api/upload-image.ts`), which
the event cover uses too; it wraps the `uploadFile` helper
(`lib/api/upload-file.ts`). Event photos stream from disk with their own
`UploadTask` instead (see [Event photos](#event-photos)). The protocol is in
`docs/uploads.md`.

`uploadImage` starts over with a new upload URL once on
`IMAGE_UPLOAD_EXPIRED` / `IMAGE_UPLOAD_REJECTED` and retries a `409` (another
device changed the avatar at the same moment) once; `useSetAvatarMutation`
refetches the user if the conflict persists. A `429` blocks further attempts
until `Retry-After` has passed. The shared `Avatar` component
(`components/ui/avatar.tsx`) shows the photo in settings and the members list
with an initial as the fallback, and caches by user id and uploaded object
rather than by the presigned URL, which changes on every fetch.

## Event cover

Organizers set, change or remove an event's cover from the Cover Photo row in
event settings, which non-organizers never reach (the screen sends them back).
`useChangeEventCover` mirrors the avatar flow: `PhotoCropModal` with a 16:9
window lets the person move and scale the photo. The modal wraps the shared
`PhotoCropper` (`components/photo-cropper.tsx`, geometry in
`lib/photo-crop.ts`); the new event's cover uses it too. `prepareCoverImage` (`features/events/lib/cover-image.ts`)
cuts out the framed rectangle, downscales to 1920px wide and re-encodes as
JPEG before `uploadImage`.

`useSetEventCoverMutation` and `useRemoveEventCoverMutation` put the returned
event in the detail cache and refresh the list. After a `409` that survives
the retry, or a `403` because the caller is no longer an organizer, they
refetch the event and its members so the screen reflects the change. Covers
are cached by event id and uploaded object (`getEventCoverCacheKey`), not by
their signed URL, which changes on every fetch.

A new roll's first frame (04.5) is picked before the roll exists:
`useNewEventCover` crops and re-encodes it on the device, and once the create
returns, `useSetNewEventCoverMutation` uploads it to the new roll. If that
upload fails the roll is still loaded, and the organizer is told to add the cover
from the roll's settings.

## Event photos

Chapter 08 uses a per-roll upload tray independently of its screens. The
screen hook handles picking and quota prompts, `api/upload-event-photos.ts`
owns mint/PUT/confirm, and `lib/upload-queue.ts` owns job state, retries and
cancellation. `lib/upload-queue-storage.ts` retains files and account-scoped
snapshots. `UploadQueueProvider` restores them after authentication.

The shared protocol is in `docs/uploads.md`; device lifecycle, retry,
reconciliation and cleanup details are in [Photo uploads](./photo-uploads.md).

## Joining a roll

Chapter 06. Home's scanner button and "Join with an envelope" open `/join`
(`join-scan-screen.tsx`, 06.1): the camera reads QR codes, and Paste a link
(06.2) offers the invite found on the clipboard, alone or in a message. Either
one replaces the scanner with `/join/[token]` (`join-invite-screen.tsx`), so
going back lands on Home. Tokens are read the way the API reads them
(`extractInvitationToken` in `lib/invite.ts`): every token is a UUID, alone or
in a `/join` or `/invite` link on any domain, with any text around it. Without
one, the scanner and the sheet stay open and say there is no invite.

The envelope reads `GET /events/invites/:token/preview`. It shows the roll and
joins it (06.4, 06.5); a member goes straight to the roll (06.7), and a join
lands on it with a note saying they are in (06.6, `useArrivalNote`).
Every other preview state, and a 404, is a returned envelope saying why
(06.8–06.13). The preview doesn't name a suspended event, so its paper stays
empty. When a join is refused because the roll changed since it
opened, the preview is fetched again and shows the new state. "Unblock and
join" lifts the caller's own block on the organizer, then joins.

`/join/[token]` is open signed out. The preview needs an account, so it reads
`GET /events/invites/:token/public` instead, the invite web page's address, and
shows the event's name, host and day, or that it has closed. A 404 says the
invite doesn't open, before anyone makes an account for it. It stays a sealed
envelope (06.3) while that loads and when it can't be reached. "Create an account" and
"Sign in" both keep the token in `lib/pending-invite.ts` (memory only, for the session); the auth context
lands on the envelope after sign-in, or after onboarding's last step for a
new account. Links in the app's own scheme (`everglowmobile://join/<token>`
or `…/invite/<token>`) reach the envelope through `app/+native-intent.tsx`.
On Android a link opens the app only if its host is in `android.intentFilters`
in `app.json`: the Auth0 plugin removes the app's scheme when no host is named.
Universal links and the invite web page are EV-140.

## Legal pages

The legal text lives only on the website. Terms, Privacy and Child safety on
the account screen, the terms and privacy links in onboarding, and "What this
means" on a suspended event open the website's page in the in-app browser
(`expo-web-browser`) through `openLegalPage` in `lib/website.ts`. That file
holds the website's base URL (`WEBSITE_URL`) and the path of each page. The
site serves English only, so links use `/en` whatever the app's language.

Contact us on the account screen and the address on the suspended screen start
an email through `useContactUs`. The addresses are in `CONTACT_EMAILS` in the
same file and match `landing/src/lib/contacts.ts`. A phone without a mail app
gets the address copied.
