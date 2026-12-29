# API

This document covers server communication in the Everglow mobile app: the shared client under `lib/api/`, React Query setup, and the feature `api/` layer that wraps them.

**Convention hierarchy:** API code follows [codebase conventions](./code-conventions.md). Feature `api/` folders sit inside the layout defined by [feature code organization](./feature-code-organization.md).

**Reference implementation:** `features/profile/api/` is the model for feature API hooks. Prefer that layout when adding or refactoring feature API code; parts of `features/events/` still predate the full feature structure.

## Shared client (`lib/api/`)

| Path                | Role                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `generated/`        | Auto-generated SDK, types, and React Query helpers. **Do not edit by hand.** Regenerate with `pnpm openapi:generate`. |
| `axios-instance.ts` | Axios instance with auth token injection, 401 handling, and `toApiError` on failed responses                          |
| `hey-api.config.ts` | Wires the generated client to our Axios instance                                                                      |
| `envelope.ts`       | `unwrapEnvelope` for the `{ data, meta }` API response shape                                                          |
| `errors.ts`         | `toApiError` / `getErrorMessage` — see [Exception handling](./exception-handling.md)                                  |

Generated SDK functions are imported from `@/lib/api/generated`. Query key helpers and `*Options` / `*Mutation` factories are in `@/lib/api/generated/@tanstack/react-query.gen`.

Prefer wrapping generated helpers in feature `api/` hooks rather than calling the SDK directly from screens, components, or form hooks.

### Time limits

API requests end after 10 seconds (`axios-instance.ts`), and uploads have limits of their own ([Photo uploads](./photo-uploads.md)). Pictures get theirs from the phone's own networking:

- **iPhone:** the image library stops a picture after 15 seconds without a byte.
- **Android:** React Native's client has no limit, so five pictures that never get an answer would hold back every other one from the same server. [`modules/network-timeouts`](../modules/network-timeouts/android/src/main/java/social/everglow/network/Timeouts.kt), a small Expo module, gives it one: 15 seconds to connect, and 20 seconds without a byte. A slow picture goes on for as long as bytes keep arriving. It only takes effect in a new native build.

### When this version no longer works

`RequiredUpdate` (`components/required-update.tsx`) lies over the whole app with "Update Everglow" when the API says that this version is too old. It asks `GET /app/minimum-versions` at the start and on each return to the app, behind whatever is on screen, with a limit of 5 seconds. Only a clear answer changes anything: offline, an error or an odd answer leaves the app as it is. Nothing on the phone is cleared, and the page goes away when the limit does.

It compares the version of the installed build (`expo-application`). A development build and `pnpm preview` never ask. How to set a limit is in the [API's deployment guide](../../api/docs/deployment.md#when-an-old-app-has-to-update).

## React Query (`lib/query/`, `providers/query-provider.tsx`)

- `QueryProvider` wraps the app in `app/_layout.tsx`, above `AuthProvider`, which clears the cache on sign-out and when a 401 ends the session
- Default query options: 60s stale time, 2 retries (none after a timeout, see [Reads that are tried again](./exception-handling.md#reads-that-are-tried-again)), refetch on focus
- Feature mutations should update or invalidate keys from the feature's `keys.ts`
- `onlineManager` follows NetInfo. Offline, queries pause instead of failing, so a screen that must say it is offline reads `useIsOnline()` (`hooks/use-is-online.ts`). A connection error with a network isn't "offline": Everglow can't be reached
- Whether this phone may still show an event's photos and invites is one rule, worked out from the last answers and never kept anywhere else. **Refused:** a 403 or 404 about the event or its photos counts until the API answers with them again, whatever fails in between (`api/refusals.ts` in `features/events`). **Closed:** once its closing time has passed, `useEventQuery`, `useListedEvent` and Home give the event as closed until the API answers (`clockSays` in `features/events/lib/events.ts`), and ask again every minute while the page is open. An answer from after the closing time that it is still open counts for five minutes, since the phone's clock may be ahead. A page that shows an event's photos asks `useMayShowPhotos`. A change the app makes to an event itself keeps `updatedAt`, because only the API's answers count
- Offline, mutations fail at once with a connection error (`networkMode: "always"`), so the screen can say so. The API client doesn't send them, not then and not later (`axios-instance.ts`)
- A change that got no answer may still have been made (`mayHaveReachedApi`; not when it was never sent, because the phone was offline or the login couldn’t be renewed). Load again what it changes, say "We couldn’t confirm …" instead of "Couldn’t …", and don't show what may no longer be true, such as the code of an invite that was being reset
- Once the API has said yes, don't wait for Home's list: refresh it in the background, so the sheet closes at once on a slow network

### Saved for the next launch

A query that Home needs to open without waiting for the network opts in with `meta: { persist: true }`. Today that is Home's events list. `lib/query/session-persister.ts` writes those queries, the profile and who Auth0 says is signed in to one snapshot (`lib/session-cache.ts`), a second after they change:

- What is written: every opted-in query that holds an answer, saved as that answer even if a later refetch failed. Nothing is written until one of them has answered, so the profile arriving first never replaces last time's events with none.
- Where: `Paths.cache/session/snapshot.json`. That is app-private, encrypted at rest by the OS, and left out of device backups. No tokens and no upload links. The events list carries cover links that expire within minutes; offline, covers already seen come from expo-image's disk cache.
- When it is read: at every launch with a valid session on the phone, before anything is asked of the API. The profile and the events are then loaded again behind the screen. It waits up to a second to hear from Auth0 who is signed in; after that, who signed in last on this phone counts (`lib/sign-in-note.ts`). An account that was suspended or still onboarding waits for `GET /users/me`, and opens from the snapshot only when that can't be reached. A snapshot for another Auth0 subject, one older than 7 days, or one that doesn't parse is deleted instead, and so is one React Query can't load. Each saved answer is also read by its own age: one loaded more than 7 days ago is left out even if the snapshot was saved since. With nothing usable the app shows "can't connect" as before.
- When it goes: every time the auth context clears the account (sign-out, account deletion, a 401), together with React Query and expo-image's memory and disk caches; and at launch with nobody signed in, or when a sign-in starts.
- Opt in only for what Home needs to open. Never for a query whose links last longer than minutes, or for data that is not the signed-in person's to see.

## Feature `api/` layer

All server communication for a feature lives in `features/<name>/api/`. Split by concern:

| File           | Purpose                                              |
| -------------- | ---------------------------------------------------- |
| `keys.ts`      | React Query key factory for this feature             |
| `queries.ts`   | `useQuery` hooks (add when the feature fetches data) |
| `mutations.ts` | `useMutation` hooks                                  |

Export hooks and key factories as named exports. Screens and presentational components must not import the generated SDK or call Axios directly; they go through these hooks (enforced by ESLint; see [feature code organization](./feature-code-organization.md#eslint-enforcement)).

### `keys.ts`

Define a key factory object with specific key functions. Reuse generated query key helpers from the OpenAPI client when available.

```ts
import { usersControllerFindMeQueryKey } from "@/lib/api/generated/@tanstack/react-query.gen";

export const profileKeys = {
  me: () => usersControllerFindMeQueryKey(),
};
```

Generated keys do not share a feature prefix, so a root key like `["profile"]` would not match them; invalidate the specific keys a change affects. Features don't clean up on sign-out: `AuthProvider` clears the whole cache whenever the account signs out.

### `queries.ts`

Add this file when a screen fetches data with React Query instead of reading it from context or local state. Use generated `*Options` helpers from `@/lib/api/generated/@tanstack/react-query.gen` where possible, and reference keys from `keys.ts`.

Profile reads the current user from `useAuth`, and its `api/queries.ts` holds the username availability check that its form hook calls. Use queries when the feature owns its own fetch lifecycle.

### `mutations.ts`

Wrap generated SDK functions in `useMutation` hooks. Follow this pattern:

1. Call the generated SDK function with `throwOnError: true`
2. Unwrap the API envelope with `unwrapEnvelope`
3. Update React Query cache and/or app context in `onSuccess`
4. Export a named hook (for example, `useUpdateProfileMutation`)

```ts
const { data } = await usersControllerUpdateMe({ body, throwOnError: true });
return unwrapEnvelope(data);
```

Auth-sensitive updates should also sync app context when appropriate (for example, `updateUser` after a profile update).

## Naming

| Item              | Convention                         | Example                              |
| ----------------- | ---------------------------------- | ------------------------------------ |
| Query keys export | `<feature>Keys`                    | `profileKeys`                        |
| Mutation hooks    | `use<Action><Entity>Mutation`      | `useUpdateProfileMutation`           |
| Query hooks       | `use<Entity>` / `use<Entity>Query` | Prefer generated names when wrapping |

## Types

Re-export DTOs the feature needs from `@/lib/api/generated` in `features/<name>/types.ts`. Do not duplicate or hand-write parallel DTO definitions. Only export types the feature actually uses.

```ts
export type { UpdateUserDto, UserResponseDto } from "@/lib/api/generated";
```

Feature-local UI types stay in the hook or component that owns them unless shared across the feature.

## Adding API to a feature

1. Add `types.ts` re-exports from `@/lib/api/generated` for the DTOs you use.
2. Add `api/keys.ts` with an `all` root and specific key functions.
3. Add `api/queries.ts` and/or `api/mutations.ts` wrapping the generated SDK with `throwOnError` and `unwrapEnvelope`.
4. Call those hooks from feature hooks (screen hooks or form hooks), never from screens or presentational components.
5. On mutation success, update or invalidate keys from `keys.ts` (and sync context when needed).
6. Surface failures with `getErrorMessage` — see [Exception handling](./exception-handling.md).

## Review checklist

- [ ] Server calls live in `api/`, split across `keys.ts`, `queries.ts`, and/or `mutations.ts`
- [ ] Generated SDK calls use `throwOnError: true`
- [ ] Responses are unwrapped with `unwrapEnvelope` before returning from `mutationFn` / `queryFn`
- [ ] Mutations update or invalidate cache through the feature key factory
- [ ] Auth-sensitive updates also sync app context when appropriate
- [ ] `queries.ts` is added when the feature owns fetch lifecycle; context or props are used when data is already available elsewhere
- [ ] Generated `*Options` and query key helpers are preferred over hand-rolled keys
- [ ] No hand-edits under `lib/api/generated/`
- [ ] DTOs are re-exported from `@/lib/api/generated`, not copied
