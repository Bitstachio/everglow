# Exception handling

How the mobile app turns API and transport failures into user-facing errors.
This is separate from [API](./api.md) (client setup, React Query, feature `api/`
hooks) and [Screen state](./screen-state.md) (how loading and failed-load pages
are displayed). Server catalog and when the API throws `ApiException`:
[api/docs/api-exceptions.md](../../api/docs/api-exceptions.md).

Copy for known API codes lives in the i18n `errors` namespace — see
[i18n](./i18n.md).

---

## Pipeline

There is no React error boundary for API failures. The global handler is the
**Axios response interceptor** on the shared instance. A throw while rendering
is a different path: [Render crashes](#render-crashes).

```
HTTP / network failure
  → axios response interceptor (lib/api/axios-instance.ts)
      → 401: optional session-expired callback (auth context)
      → 403 ACCOUNT_SUSPENDED: optional suspended callback (auth context)
      → Promise.reject(toApiError(error))
  → feature mutation / query / form catch or onError
      → getErrorMessage(error, "Fallback…") for display
      → getErrorCode(error) when the UI must branch on a specific code
```

`toApiError` is the normalization step. Feature code should not re-read
`error.response?.data` or Nest `message` strings.

---

## Global handler (Axios interceptor)

Source: [`lib/api/axios-instance.ts`](../lib/api/axios-instance.ts).

On every failed response:

1. If status is **401**, call the handler registered via `setUnauthorizedHandler`
   (wired from auth context to clear the session and send the user to login;
   a password change that revokes the session uses the same path, `endExpiredSession`).
   It does nothing after a deliberate sign-out: a deleted account's token
   answers 401 at once, and that must not replace the Deleted screen.
2. If the code is **`ACCOUNT_SUSPENDED`**, call the handler registered via
   `setSuspendedHandler` (auth context reloads the account and opens the
   suspended screen, once). That screen asks for the account again when the app
   comes to the front or reconnects, and opens Home once it is restored.
   A login that can't be renewed never gets this far unless Auth0 refused it: the
   request interceptor fails the request first, with `createConnectionError`
   offline or `createSignInCheckError` online. Both are `isConnectionError`
   (nothing was refused, try again); use `isUnreachableError` to pick the words. See
   [Opening the app](../../docs/authentication.md#12-opening-the-app).
3. Reject with **`toApiError(error)`** so callers always see an `ApiError`
   (or a safe wrapper), never a raw Axios error.

Success responses pass through unchanged. Request errors (no response) also go
through `toApiError` and become a network copy string.

---

## `toApiError` and the translation table

Source: [`lib/api/errors.ts`](../lib/api/errors.ts),
[`lib/api/error-messages.ts`](../lib/api/error-messages.ts),
[`locales/en/errors/`](../locales/en/errors/).

| Input                                | What the user sees                                                                                       |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| HTTP response with `data.code` (4xx) | `messageForApiErrorCode(code)` via i18n `errors:<code>`, or a generic safe string if the code is unknown |
| HTTP 5xx                             | Generic safe string from i18n (`common:error.generic`) — never the server body                           |
| No response, or a 502, 503 or 504    | `common:error.unreachable` when the phone has a network, `common:error.offline` when it has none         |
| Already an `ApiError`                | Unchanged                                                                                                |
| Other `Error` / unknown              | Wrapped; UI should prefer `getErrorMessage`’s fallback                                                   |

**Nest / API `message` is never shown.** The interceptor keeps `status`,
`code`, and `Retry-After` (as `retryAfterSeconds`) on the `ApiError` for
branching; display text comes only from the locale catalogs (or the safe /
network fallbacks above).

`getErrorMessage` re-resolves known 4xx codes through i18n at read time, so a
later locale switch does not require recreating the error. A 5xx response stays
on `common:error.generic` even when `code` is set.

---

## Translation table layout

| Piece      | Path                                                                             |
| ---------- | -------------------------------------------------------------------------------- |
| Aggregator | `lib/api/error-messages.ts` (`API_ERROR_MESSAGE_DOMAINS` → `API_ERROR_MESSAGES`) |
| Domains    | `locales/en/errors/*.json` (merged in `locales/en/errors/catalog.ts`)            |
| Runtime    | i18n namespace `errors` (same keys as the English JSON)                          |

Each domain JSON matches an API `*.errors.ts` (e.g. `users.json` ↔
`users.errors.ts`). Put new copy in the domain that owns the API code, even when
the code name suggests another area.

Guards:

- `enErrors satisfies Record<ApiErrorCode, string>` fails the build when OpenAPI
  adds a code with no English string (or a key is mistyped).
- Domains must not share keys (`error-messages.spec.ts` checks the merged
  map length equals the sum of domain sizes). New domains are listed only in
  `EN_ERROR_MESSAGE_DOMAINS` / `API_ERROR_MESSAGE_DOMAINS` (same pattern as API
  `API_ERROR_DOMAINS`).

Copy is plain user-facing strings in locale JSON. Do not parse parameterized Nest
messages. If a screen needs a value the user already typed, compose it locally
with `getErrorCode`.

When a second language ships, add `locales/<code>/errors/` with the same keys;
`messageForApiErrorCode` already goes through i18next.

---

## What feature code does

In form / screen hooks (`onError`, `catch`, query error effects):

```ts
Alert.alert("Error", getErrorMessage(error, "Failed to update profile"));
// or
form.setError("username", { message: getErrorMessage(error) });
```

- Use **`getErrorMessage(error, fallback)`** for display. Copy comes from
  the `errors` i18n namespace via the interceptor; do not re-implement product
  prose in the feature.
- Use **`getErrorCode(error)`** only when **behavior** depends on a specific
  code (e.g. map `USERNAME_TAKEN` onto a field, or read `Retry-After` for
  `RATE_LIMIT_EXCEEDED`). Do not switch on `status` or `code` just to pick a
  display string—that means the API needs a catalog code and a translation
  entry (see [api-exceptions](../../api/docs/api-exceptions.md)).
- Do **not** read `error.response?.data`, Nest `message`, or raw
  `error.message` in screens for API failures (`getErrorMessage` returns the
  fallback for non-`ApiError` values).

Retry / refetch heuristics may still key off status when that is the shared
protocol (e.g. one retry on 409 for optimistic image confirms). **Display**
still goes through the translation table for the specific code.

A request can finish after the person has left the screen. Code after
`await mutateAsync()` still runs then, so ask `useIsMounted()`
(`hooks/use-is-mounted.ts`) before an alert or anything that opens, or
`navigation.isFocused()` before navigating. Callbacks given to `mutate()`
already stay quiet once the screen is gone.

A change they would think went through is different. If its page can be left while
it runs, send it through `useTellIfLeft()` (`hooks/use-tell-if-left.ts`): while the
page is there the failure is the page's to show, and after that one alert says it,
naming the event if there is one. It covers event covers, the profile photo, the
username, ending an event, reports and decisions on them. A message about a
report never says who or what it was about. Unblocking someone (`use-unblock.ts`)
and a failed account deletion have their own alerts, which follow the person too.

When a change got no answer (`isConnectionError`), it may have been made. Say that
it isn't known, not that it failed, and load what it changed again. A step before
the change itself, such as sending the file, can only have failed: `uploadImage`
turns those into an ordinary error.

Form submit feedback lives in form hooks; see [Forms](./forms.md). Screens
must not call `Alert` directly where ESLint bans it under `features/**/screens/**`.

### Reads that are tried again

Every query follows one default rule, in
[`lib/query/retry.ts`](../lib/query/retry.ts):

| A read that failed with              | What happens                                                                      |
| ------------------------------------ | --------------------------------------------------------------------------------- |
| A lost connection, 408 or a 5xx      | Two more tries, after 1 and 2 seconds                                             |
| Nothing answered within 10 seconds   | Not tried again: the screen says so, with Try again, or keeps what it has         |
| 429 that asks for 10 seconds or less | Waits as long as `Retry-After` asks, then tries again, twice at most              |
| 429 that asks for longer             | Not tried again: the screen shows its error instead of loading for up to a minute |
| Any other 4xx, a refusal             | It is final: no second request, so the screen gets the error at once              |

Don't repeat this rule in a query. Set `retry` on one only when it needs a
different rule, and say why: the invite preview never retries a 429, because it
shares its budget with joining. Mutations are never retried by default.

---

## Adding copy for a new API code

1. API adds the code to the owning `*.errors.ts` and regenerates OpenAPI /
   the mobile client (see [api-exceptions](../../api/docs/api-exceptions.md)).
2. Add the user-facing string in the matching
   `locales/en/errors/<domain>.json`.
3. If the domain file is new, add it to `EN_ERROR_MESSAGE_DOMAINS` in
   `locales/en/errors/catalog.ts`.
4. Prefer `getErrorCode` in the feature only when the UI must branch; otherwise
   the interceptor + translation table is enough.

When migrating API errors, do not treat “no feature code references this yet”
as proof the outcome should stay a generic Nest throw. If the product outcome
will need distinct copy or a branch once the screen exists, the API should
already throw a catalog code and this table should already have an entry
(see [When to throw what](../../api/docs/api-exceptions.md#when-to-throw-what)).

---

## Render crashes

A throw while React is rendering a screen is not an API failure. Do not send it
through `toApiError` or `ScreenState` from a query. Expo Router catches it with
an error boundary and shows a placeholder instead of leaving the app.

Both boundaries live in
[`components/route-error-boundary.tsx`](../components/route-error-boundary.tsx)
and are wired from [`app/_layout.tsx`](../app/_layout.tsx):

| Boundary | Export                                  | What it catches                                                                         | What the person can do                                             |
| -------- | --------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Screen   | `unstable_settings.screenErrorBoundary` | A throw in one screen's render. The stack stays mounted. Nested layouts inherit this.   | Try again remounts that screen. Back leaves it when the stack can. |
| Root     | `ErrorBoundary`                         | A throw in the root layout itself: a provider or the navigator, where no stack is left. | Try again only.                                                    |

The placeholder is `ScreenState` with `common:crash` for the edge and title, and
`common:error.generic` for the message. `error.message` is never shown. The
error is written with `console.error` for the device log. Sending it to a crash
reporter is [EV-395](https://linear.app/mehrshadfb/issue/EV-395).

An address with no page opens [`app/+not-found.tsx`](../app/+not-found.tsx): the
same full-page message, with a way Home. A damaged invite link doesn't get there;
it opens as an invite that isn't valid.

Not caught here: event handlers, timers, stray promises, and native crashes.
Those stay in the caller (`onError`, `try/catch`) or a crash reporter. Do not
set React Query `throwOnError`; a failed load stays on the interceptor path
above.

Export `ErrorBoundary` from a single route only to replace this placeholder
for that route.
