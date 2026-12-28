# API Exceptions and Error Codes

How the API throws HTTP failures that clients can recognize by a stable
`code`, and when to use a plain Nest exception instead.

Prisma-specific strategies (findOne guards, unique races) live in
[`service-error-handling.md`](./service-error-handling.md). This doc is about
the **error envelope** and the catalog that feeds it.

---

## Why `ApiException` exists

Clients translate and branch on a machine-readable `code` in the shared error
envelope (`ApiErrorDto`), not on Nest `message` strings. Mobile owns UI copy in
`API_ERROR_MESSAGES`; the API `message` is an operator / OpenAPI description.

Before `ApiException`, services threw Nest HTTP exceptions with an ad-hoc
`{ code, message }` object where `code` was a plain string. TypeScript did not
require that value to be in the OpenAPI enum (`API_ERROR_CODES`). A new coded
throw could ship without updating the catalog; generated clients and mobile
copy never learned about it.

`ApiException` closes that gap: its constructor takes `code: ApiErrorCode`, so
only catalogued codes compile.

```ts
throw new ApiException("USERNAME_TAKEN", { username });
throw new ApiException("ONBOARDING_INCOMPLETE");
```

Status and description come from the registry (below). Do not pass a free-form
message or a string that is not in the catalog. The string must be a key of
`API_ERROR_REGISTRY` (`ApiErrorCode`); TypeScript rejects unknown codes.

Source: [`src/common/errors/api.exception.ts`](../src/common/errors/api.exception.ts).

One code answers with more than the envelope: `CHANGED_SINCE_SHOWN` adds
`lastChange`, who changed what a moderator's page still showed. Throw it as
`ChangedSinceShownException`, never as a plain `ApiException`
([docs/moderation.md §8](../../docs/moderation.md)).

---

## Error definition registry

Each catalogue entry is `{ status, message }`, where `message` is either a
fixed string or a function of throw-time params. Messages are short operator
descriptions (no client CTAs, no trailing periods). UI prose stays on mobile.

**Domains** own the entries for their codes. List each domain object once in
`API_ERROR_DOMAINS`; the aggregator merges that list into one flat registry:

| Domain        | File                                         |
| ------------- | -------------------------------------------- |
| HTTP generics | `src/common/errors/http.errors.ts`           |
| Users         | `src/users/users.errors.ts`                  |
| Events        | `src/events/events.errors.ts`                |
| Images        | `src/images/images.errors.ts`                |
| Plans         | `src/plans/plans.errors.ts`                  |
| Photos        | `src/photos/photos.errors.ts`                |
| Moderation    | `src/moderation/moderation.errors.ts`        |
| Rate limit    | `src/common/rate-limit/rate-limit.errors.ts` |

**Aggregator** merges the domains into `API_ERROR_REGISTRY`, derives
`ApiErrorCode` / sorted `API_ERROR_CODES` (OpenAPI enum), and exposes
`resolveApiErrorMessage`:

[`src/common/errors/api-error-codes.ts`](../src/common/errors/api-error-codes.ts)

Shared type: [`src/common/errors/api-error.types.ts`](../src/common/errors/api-error.types.ts)
(`ApiErrorDefinition`).

A message function's params are required wherever the code is used:
`new ApiException("ACTIVE_EVENT_LIMIT_REACHED")` does not compile without
`{ limit }`. That holds for a code typed as the whole `ApiErrorCode` union
too: the call then needs the params any code in the union takes, so a
message is never built from missing params at runtime.
`api-error-codes.spec.ts` pins this with expected type errors.

The **wire contract stays flat**: `ApiErrorDto.code` is one closed string enum.
Domain membership is catalog ownership (which `*.errors.ts` defines the code),
not a nested field on the response. Mobile UI copy files mirror those same
domain files (see [Mobile UI copy](#mobile-ui-copy)).

### Adding a coded failure

1. Add a key to the domain’s `*.errors.ts` registry object (literal keys such
   as `USERNAME_TAKEN` or `COVER_CHANGED_CONCURRENTLY`, no parallel `*_CODE`
   constant in `*.constants.ts`).
2. Set `{ status, message }` on that entry.
3. Add the domain object to `API_ERROR_DOMAINS` if it is a new file.
4. Regenerate OpenAPI and the mobile client.
5. Add mobile UI copy for the new code in the matching file under
   `mobile/locales/en/errors/` (and add the domain object to
   `EN_ERROR_MESSAGE_DOMAINS` / `API_ERROR_MESSAGE_DOMAINS` only if the file is
   new — that list is the single membership source; do not re-list domains when
   building `API_ERROR_MESSAGES`).
6. Throw with `new ApiException("THE_CODE")` or
   `new ApiException("THE_CODE", params)`.

Do not invent a code with neither a (current or expected) client branch nor
distinct translated copy. Prefer fewer codes; filter-supplied generics cover
true generics. When in doubt about copy, ask whether a client would need a
status/`getErrorMessage` workaround for this outcome—if yes, add a code even
if that screen is not built yet.

---

## Mobile UI copy

The app never shows Nest / API `message` bodies to users. Mobile maps `code` →
product copy in locale catalogs under `mobile/locales/en/errors/`
(same domain split as the table above; served via the i18n `errors` namespace).
Runtime flow (Axios interceptor, `toApiError`, `getErrorMessage`):
[mobile/docs/exception-handling.md](../../mobile/docs/exception-handling.md).

When adding a coded failure, add the matching string there after regenerating
the OpenAPI client.

---

## When to throw what

### Use `ApiException`

When **any** of these is true (judge the **product outcome**, not only what
mobile already implements):

- The client must **branch** on this outcome vs other failures with the same
  status (e.g. `USERNAME_TAKEN` vs a generic 409).
- The client needs **distinct translated copy** for this outcome (e.g.
  `AVATAR_CHANGED_CONCURRENTLY`, `PASSWORD_CHANGE_NOT_AVAILABLE`). If a screen
  would otherwise special-case `status` or override `getErrorMessage` to show
  product prose, that prose belongs in `API_ERROR_MESSAGES` and the API must
  throw a catalog code.

A pathway in today’s frontend that shows a meaningful message is a strong
signal to code the error—but it is **not** the only signal. The mobile app is
incomplete: an endpoint may throw a product-specific failure before any screen
handles it. Ask whether a future (or existing) client **would** need a distinct
`code` and translation entry for that outcome. If yes, add the catalog code and
mobile copy now; do not leave it uncoded just because no hook reads it yet.

Hiding a control in the UI (e.g. Change Password for social identities) does
**not** mean the API may stay uncoded: if the failure can still reach
`getErrorMessage` / an Alert, give it a code and a translation entry.

The code must already exist in `API_ERROR_REGISTRY`.

### Authorize with `authorize()`

A CASL check that fails goes through
[`authorize()`](../src/casl/authorize.ts), the only place a bare 403 comes
from:

- **A caller with no access at all** (not a member, not onboarded) gets the
  bare `FORBIDDEN`, and nothing more about the event.
- **A member whose role doesn't allow the action** gets a code that says
  which role it needs, so the app can explain it: `ORGANIZER_ONLY` (managing
  the event, deleting someone else's photo, reading or resolving reports) or
  `VIEWER_CANNOT_UPLOAD`. Pass `{ isMember, refusal }` to get it.

```ts
authorize(ability, EVENT_ACTIONS.UPDATE, subject(EVENT_SUBJECT, event), {
  isMember: event.eventAccesses.length > 0,
  refusal: "ORGANIZER_ONLY",
});
```

Every other refusal of a caller who has access is a product rule with its own
code: `LAST_ORGANIZER`, `CANNOT_CHANGE_OWN_ROLE`, `TARGET_NOT_A_MEMBER`,
`CANNOT_RESOLVE_OWN_REPORT`, `REPORT_ALREADY_RESOLVED`, and so on.

### Use a generic Nest HTTP exception

When the generic status code’s translation is enough, or the failure must stay
opaque:

- `NotFoundException` — resource missing, or hidden on purpose (an organizer's
  block reads as an unknown invite link); `NOT_FOUND` copy is fine.
- `BadRequestException` — validation / format the client already owns locally
  (e.g. username format after DTO + form checks); no distinct API translation
  needed.
- `UnauthorizedException` — the token, or the account it maps to, can't be
  used. The client is only told to sign in again, so a deleted or tombstoned
  account stays opaque. It always takes
  `RESPONSE_TEMPLATES.TOKEN_REJECTED(reason)`: `JwtAuthGuard` gives
  passport's reason for every token it refuses, and `UsersService` the
  account's.
- `ServiceUnavailableException` — Auth0 gives no answer. `JwtAuthGuard` throws
  it when the signing keys can't be fetched to check a token, with
  `RESPONSE_TEMPLATES.SIGNING_KEYS_UNAVAILABLE(reason)`: a 401 would sign the
  client out. `Auth0ManagementService` throws it for a password-change ticket.
  The client gets `INTERNAL_ERROR`, keeps its session and can try again.

There is no generic 403, 409 or 422 to throw. A 403 is `authorize()` or an
`ApiException`, and a 409 or 422 always means a product rule the app explains,
so it is always an `ApiException`.

`AllExceptionsFilter` maps status → a generic catalog code when the exception
has none (see below). Those generics (`FORBIDDEN`, `CONFLICT`, …) are for true
generics—not a substitute for product-specific copy.

If the throw carries a debug message, build it with
[`RESPONSE_TEMPLATES`](../src/common/constants/templates.constants.ts) (for
example `RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND("User", "ID", id)`). Do not
inline an equivalent string. Match template to status: not-found throws use
`RESOURCE.NOT_FOUND`, format-style bad requests use `INVALID_FORMAT`, a value
outside what is allowed uses `INVALID_VALUE`, a refused token uses
`TOKEN_REJECTED`, and so on—do not pass a bad-request template into
`NotFoundException`. The
message is what the request's log line gives as `errorReason`, so write it
for whoever traces the request: name the field and the value.

**Lint** (`api/eslint.config.mjs`) holds these rules outside tests, so an
uncoded product refusal fails CI. TypeScript cannot enforce them, because
Nest's constructors accept `any`. Specs are exempt so filter tests can pass
raw Nest messages.

| Exception                      | Allowed                                                                  |
| ------------------------------ | ------------------------------------------------------------------------ |
| `NotFoundException`            | `RESPONSE_TEMPLATES.RESOURCE.NOT_FOUND(...)` or no argument              |
| `BadRequestException`          | `RESPONSE_TEMPLATES.INVALID_FORMAT(...)` or `INVALID_VALUE(...)` or none |
| `UnauthorizedException`        | `RESPONSE_TEMPLATES.TOKEN_REJECTED(...)`, always                         |
| `ForbiddenException`           | only inside `src/casl/authorize.ts`                                      |
| `ConflictException`            | never: throw an `ApiException`                                           |
| `UnprocessableEntityException` | never: throw an `ApiException`                                           |
| `HttpException`                | never: throw an `ApiException` or a subclass above                       |

### Do not

- Throw a Nest exception with a `{ code, message }` body: only
  `ApiException` carries a code.
- Put user-facing English in the API registry or in Nest messages for the app
  to display.
- Leave a product outcome uncoded and rely on the client to infer meaning from
  HTTP status (or to hardcode display strings in a feature hook).
- Add a new specific code with **no** branch and **no** distinct translation.

---

## What the old constants pattern was for

Domain `*.constants.ts` files used to own large `*_SERVICE_ERRORS` maps and
parallel `*_CODE` constants: human strings used both as Nest throw bodies and
as de-facto client copy, with coded throws built as
`ForbiddenException({ code: SOME_CODE, message: … })`.

That model is gone:

- Catalogued outcomes live in `*.errors.ts` (status + operator `message`) and
  are thrown with `ApiException("THE_CODE")`.
- Clients key off `code`, not Nest constructor strings.
- `*.constants.ts` keeps domain knobs (limits, patterns, prefixes), not a
  parallel error-message table.
- Uncoded Nest throws use `RESPONSE_TEMPLATES` (or no message). The filter
  supplies generic `code`/`message` for those responses.

---

## Filter-supplied generic codes

When an `HttpException` (or unhandled throw) reaches `AllExceptionsFilter`
without a catalog `code`, the filter assigns one from status:

| Status            | Code                   |
| ----------------- | ---------------------- |
| 400               | `BAD_REQUEST`          |
| 401               | `UNAUTHORIZED`         |
| 403               | `FORBIDDEN`            |
| 404               | `NOT_FOUND`            |
| 409               | `CONFLICT`             |
| 429               | `TOO_MANY_REQUESTS`    |
| 422               | `UNPROCESSABLE_ENTITY` |
| 500 (+ other 5xx) | `INTERNAL_ERROR`       |
| other 4xx         | `BAD_REQUEST`          |

Definitions: [`src/common/errors/http.errors.ts`](../src/common/errors/http.errors.ts).

Rules:

- An existing catalog `code` on the exception body always wins (e.g.
  `ApiException`, `RateLimitExceededException` → `RATE_LIMIT_EXCEEDED`).
- For the generic fill-in, the client-facing `message` comes from the registry —
  not from Nest constructor strings (those are not a client contract).
- What the client does not see goes to the logs. For every error the filter
  records `errorCode` and `errorReason` on the response, and the request's
  completion line carries them, at `warn` for a 4xx and `error` for a 5xx (see
  [logging-conventions.md](./logging-conventions.md) §2). The reason is the
  exception's own message, its code's `logMessage` when the message names a
  person, or a validation failure's field errors.
- An uncoded **5xx** also gets its own **error** line with the stack and
  `REQUEST_UNHANDLED_ERROR`, the same alert path as an unhandled throw.
- Unhandled non-HTTP failures still log server-side at **error**; the client
  only sees `INTERNAL_ERROR` and the registry message (no stack / internal
  detail).
- A client error that Express or its body parser raises as an `http-errors`
  object keeps its 4xx status and gets the generic code for it: 413 for a body
  over the size limit, 415 for a charset or encoding the parser can't read,
  400 for an upload the client dropped. It is the client's mistake, so the
  filter logs it at **warn** as `request.body_rejected` instead of
  `REQUEST_UNHANDLED_ERROR`. That line is its only record: the body parser runs
  before the access log's middleware, so there is no completion line. Nest
  already turns malformed JSON into a 400 `BadRequestException`.
- Every error response includes both `code` and `message` (`ApiErrorDto`
  marks them required).

Specific product codes remain `ApiException`. Generics stay plain Nest throws.

---

## What validation refuses

Every request goes through `RequestValidationPipe`
([`src/common/validation/`](../src/common/validation/request-validation.pipe.ts))
before a handler runs. A request it refuses is a 400 `BAD_REQUEST`; which field
and why is in the log line's `errorReason`, not in the answer.

- **Types are exact.** `"true"` is not `true` and `"5"` is not `5`. Query values
  are always text, so a DTO that wants a number there adds
  `@Type(() => Number)`, as `CursorPageQueryDto.limit` does.
- **Unknown fields are refused**, not dropped.
- **The body is one object**, at most four levels deep. Lists go in a field with
  `@ArrayMaxSize`.
- **Text other people read** uses `@IsReadableLine()` (names and titles: one
  line, something visible, no control characters, no direction overrides) or
  `@IsReadableText()` (longer text: line breaks and tabs are fine). Add one of
  them, and `@MaxLength`, to every new text field. Postgres can't store a NUL,
  so a field without them can turn a bad request into a 500.
- **Dates have a range the database can store.** JavaScript reads years far
  outside it.

---

## Envelope shape

`AllExceptionsFilter` writes `ApiErrorDto`: required `message`, required `code`,
and `meta`. Coded throws from `ApiException` use registry values; uncoded Nest
throws get a generic `code`/`message` as above. See
[`src/common/errors/api-error.dto.ts`](../src/common/errors/api-error.dto.ts)
and [`src/common/filters/all-exceptions.filter.ts`](../src/common/filters/all-exceptions.filter.ts).
