# Rate Limiting

How the API limits request rates, the 429 envelope clients handle, and how to put a limit on a new endpoint. Implementation lives in
[`api/src/common/rate-limit/`](../api/src/common/rate-limit) plus one config file,
[`api/src/config/rate-limit.config.ts`](../api/src/config/rate-limit.config.ts). It is built on
[`@nestjs/throttler`](https://github.com/nestjs/throttler).

## Adding a limit to an endpoint

One line on the handler, naming a tier:

```ts
@Post("join")
@RateLimit("sensitive")
async join(...) {}
```

That is the whole code change. No numbers in controllers, no module imports (`RateLimitModule` is global), no
Swagger decorator (the 429 is documented centrally), no test changes (the integration suite runs with rate
limiting off).

Then list the route under its tier in the [Tiers](#tiers) table. `route-contract.integration.spec.ts` compares that table
with the code and fails until they agree, so moving or removing a limit means editing the table too.

To exempt a handler or a whole controller from every limit, the global default included:

```ts
@Get()
@SkipRateLimit()
getHello() {}
```

Name the route in the table's `default` row as well, and in the same spec, which allows only `GET /api/v2` today.

To add a tier, add one entry to `RATE_LIMIT_TIER_DEFAULTS` in
[`rate-limit.constants.ts`](../api/src/common/rate-limit/rate-limit.constants.ts). The `@RateLimit` argument type,
the env override names, and the config all derive from that object. Document the new env pair in `api/.env.example`, and
add the tier's row to the table, in the same order as the object.

## Tiers

Declared once in `RATE_LIMIT_TIER_DEFAULTS`. Each is overridable per environment with
`RATE_LIMIT_<TIER>_LIMIT` and `RATE_LIMIT_<TIER>_TTL_SECONDS`; an invalid or non-positive value falls back to the
default (`parseIntegerEnv`, same convention as the other config files).

| Tier        | Default     | Keyed by                           | Bucket spans | Applied to                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------- | ----------- | ---------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `default`   | 1000 / 60 s | client IP                          | all routes   | Every route, automatically (global guard). `GET /api/v2` is exempt.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `sensitive` | 10 / 60 s   | user id (IP if the route has none) | one route    | `POST /events/join`, `GET /events/invites/:token/preview`, `POST /events/:eventId/regenerate-url`, `POST /events/:eventId/invites/:accessLevel/regenerate`, `DELETE /events/:eventId/bans/:userId`, `POST /users/me/onboarding`, `POST /users/me/password-change-ticket`, `DELETE /users/me`, `POST /photos/:photoId/reports`, `POST /events/:eventId/participants/:targetUserId/reports`, `POST /events/:eventId/reports`, `PATCH /reports/:reportId`, `PUT /users/me/blocks/:userId`, `DELETE /users/me/blocks/:userId`, `GET /admin/reports/:reportId/evidence`, `GET /admin/users/:userId/picture` |
| `uploads`   | 30 / 60 s   | user id (IP if the route has none) | one route    | `POST /events/:eventId/photos/upload-urls` (up to 20 slots per request), `POST /users/me/avatar/upload-url`, `POST /events/:eventId/cover/upload-url`                                                                                                                                                                                                                                                                                                                                                                                                              |
| `lookup`    | 120 / 60 s  | user id (IP if the route has none) | one route    | `GET /users/username-availability` (debounced while typing; `sensitive` would throttle normal use); `GET /events/invites/:token/public` (by address, since nobody is signed in; a venue's guests share one) |

Semantics: a caller may make `limit` requests per window. The request that exceeds it starts a block lasting one
window (`Retry-After` counts it down); requests during a block are rejected and not counted. Every request that
reaches a guard counts, whatever its outcome, so ten wrong invitation guesses spend the `join` budget just as ten
successful joins would.

A route with `@RateLimit` is subject to both its tier and the global default. The tiers are independent buckets.

## Not a tier: the username change limit

Changing a username after onboarding is limited to **2 changes per 14 days**, like Instagram (`USERNAME_CHANGE_LIMIT` and `USERNAME_CHANGE_WINDOW_DAYS` in `api/src/users/users.constants.ts`). That is a product rule over days, not request throttling, so it is not a tier. It lives in `UsersService.update`:

- Each real change is recorded in `UsernameChange` (user, old and new username, time). Choosing the first username at onboarding and saving the same username do not count, and name-only updates are never limited.
- Inside the update's transaction the user's row is locked (`SELECT … FOR UPDATE`) before counting, so changes sent at the same moment are counted one after another. On real Postgres, five simultaneous changes record exactly two; without the lock all five got through.
- Over the limit, `PATCH /users/me` answers **429** with `code: USERNAME_CHANGE_LIMITED` and a message naming the time. There is no `Retry-After` header: instead, `GET /users/me` returns `details.usernameChangeAvailableAt` (null when a change is allowed now), so the app can show the date before the user tries.

## Not a tier: the daily report limit

One member may file **20 new reports per event in 24 hours** (`REPORT_DAILY_LIMIT`, an environment variable read in `api/src/config/moderation.config.ts`; anything but a whole number of at least 1 falls back to 20). It is a product rule as well: it counts saved reports, not requests, so a repeat or a refused request uses nothing. It lives in `ReportsService.saveReport`, under a lock per member and event. Over the limit, the three report endpoints answer **429** with `code: REPORT_DAILY_LIMIT_REACHED` and no `Retry-After`. What counts and what doesn't is in [moderation.md](./moderation.md) §2.

## Keying and guard order

The rule: **per authenticated user where a verified user exists, per client IP otherwise.**

The constraint that shapes the design: Nest runs guards in the order global, controller, handler. A global
`APP_GUARD` therefore runs _before_ the controller-level `JwtAuthGuard`, when `req.user` is not set yet. A single
global guard cannot key by user. Reading the user id out of the bearer token at that point would mean trusting an
unverified token, and an attacker could put a different `sub` in each request to mint unlimited fresh buckets.

So there are two guards sharing one base class (`rate-limit.guard.ts`):

1. **`IpRateLimitGuard`**, registered as `APP_GUARD`. Runs first on every request, enforces the `default` tier,
   keys on the client IP only, and never looks at the token. Because it runs before authentication it also bounds
   unauthenticated traffic: requests that will end in a 401 are counted and throttled like any others. It is a
   flood ceiling per address, not a per-user quota, and its default is sized for many guests behind one venue NAT.
2. **`UserRateLimitGuard`**, attached by `@RateLimit(tier)` with `UseGuards` at **handler** level. Handler-level
   guards run after controller-level ones, so by then `JwtAuthGuard` has verified the token and `req.user.id` is
   trustworthy. It keys on that id. On a route with no authenticated user (the public invite) it falls back to the
   client IP.

This is why `@RateLimit` is typed as a method decorator: on a class it could be ordered before
`@UseGuards(JwtAuthGuard)` and silently degrade to IP keying.

Other keying details:

- Trackers are prefixed (`user:<id>`, `ip:<addr>`), so a user id can never collide with an address.
- The admin dashboard calls the API from its own server, so everyone on it shares that server's address and its one
  `default` bucket. The `sensitive` limit on report evidence and on a profile picture is per moderator
  as usual.
- IPv6 addresses are folded to their /64 (throttler's `normalizeIp`), so one host cannot rotate through its own
  subnet.
- Storage keys are SHA-256 hashes of `tier:scope:tracker`; raw ids and addresses are not stored as keys.
- A rejected request from an unauthenticated caller never reaches the user guard: `JwtAuthGuard` answers 401
  first, and only the IP tier has counted it.

## The 429 response

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 37

{
  "message": "Too many requests, please try again later",
  "code": "RATE_LIMIT_EXCEEDED",
  "meta": { "timestamp": "...", "path": "/api/v2/events/join" }
}
```

- The guard throws `RateLimitExceededException`, an `HttpException` whose body carries `code`. It goes through
  `AllExceptionsFilter` like every other error, so the envelope is the standard one.
- `AllExceptionsFilter` now surfaces a string `code` from any `HttpException` body. That is what makes
  `RATE_LIMIT_EXCEEDED` reach the client, and it does the same for the codes that already existed (such as
  `STORAGE_RESERVATION_CONFLICT`), which were previously thrown but dropped. No other body fields are exposed.
- `Retry-After` is whole seconds, at least 1. Throttler's own `X-RateLimit-*` / `Retry-After-<tier>` headers are
  switched off: with two tiers on a route they are ambiguous, and the suffixed retry header is not one clients
  understand.

### OpenAPI

The error envelope is its own Nest DTO, `ApiErrorDto` (`api/src/common/errors/api-error.dto.ts`).
`createOpenApiDocument` registers it with `extraModels` so Nest publishes `#/components/schemas/ApiErrorDto`.
`code` is the closed enum from `API_ERROR_CODES`. Changing that enum, or any other envelope field, is an edit
to the errors module, then a spec and client regen. It does not belong in rate-limit Swagger.
`AllExceptionsFilter` types its body as that same DTO.

The 429 is documented separately. `documentRateLimitResponses` (`rate-limit.swagger.ts`) runs inside
`createOpenApiDocument` after Nest builds the document, adds `#/components/responses/TooManyRequests`
(`Retry-After`, and a JSON body that `$ref`s `ApiErrorDto` with a rate-limit example), and references that
response from every operation except those marked `@SkipRateLimit()`. Controllers declare nothing.

Adding or removing `@SkipRateLimit()` changes the spec, so regenerate it and the mobile client. Adding
`@RateLimit` does not. Adding a client-facing `code` means adding it to the owning domain’s `*.errors.ts`
(and `API_ERROR_DOMAINS` if the file is new), then regenerating the spec and the mobile client, and adding
UI copy under `mobile/locales/en/errors/`.

## Logging

One `warn` line, `event: "rate_limit.exceeded"`, with `tier`, `route` (`Controller.handler`), `keyedBy`
(`user` | `ip`), `userId` when keyed by user, and `retryAfterSeconds`. No IP address, token, or request data.

Ingress already logs every 429 as a `warn`, so `RateLimitRejectionLogger` emits its line **once per blocked bucket
per window**, not once per rejected request: a client hammering a blocked endpoint produces one line a minute, not
thousands. The memory behind that de-duplication is bounded (10 000 buckets, expired entries dropped first).

## Client IP behind a proxy: `TRUST_PROXY`

IP keying is only as good as `req.ip`. `configureApp` passes `TRUST_PROXY` to Express's
[`trust proxy`](https://expressjs.com/en/guide/behind-proxies.html) setting:

| `TRUST_PROXY`      | Meaning                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| unset / `false`    | **Default.** `X-Forwarded-For` is ignored; `req.ip` is the socket address.                       |
| a number, e.g. `1` | Trust that many proxy hops in front of the app. The usual setting behind one load balancer.      |
| an address list    | e.g. `loopback, 10.0.0.0/8`. Trust only those proxies. An unparseable list fails at boot.        |
| `true`             | Trust every hop. Only safe if the app is unreachable except through a proxy that overwrites XFF. |

Both wrong settings fail badly, which is why it is explicit rather than hardcoded. Off behind a proxy: every
client shares the proxy's address and the whole user base shares one `default` bucket. On with nothing in front:
any caller sets `X-Forwarded-For` and picks a fresh bucket per request.

It is `3` in the deployed environments, which run on Render. Render does not document its number, so `3` comes from a
test, and a change on their side could make it wrong. To check a deployment, send more than 120 requests in a minute to
`GET /api/v2/events/invites/<any text>/public`, each on its own connection and with a different made-up
`X-Forwarded-For`. The 121st has to answer 429. If none does, the number is wrong.

## Where the counts live

`RateLimitStorage` ([`rate-limit.storage.ts`](../api/src/common/rate-limit/rate-limit.storage.ts)) implements throttler's
`ThrottlerStorage` interface and picks a place by tier:

| Tier                   | Counted in                            | With N copies of the API                   | After a restart or deploy |
| ---------------------- | ------------------------------------- | ------------------------------------------ | ------------------------- |
| `sensitive`, `uploads` | Postgres, the `RateLimitBucket` table | The limit holds across all of them         | The count is kept         |
| `default`, `lookup`    | Memory, by each copy for itself       | A caller can reach up to N times the limit | The count starts again    |

`sensitive` and `uploads` guard what someone could guess and what costs us something, so their limit has to mean what it
says. The other two stop floods, where being out by the number of copies is fine. `default` also applies to every request,
and counting it in Postgres would add a write to each one.

- **Counting is one statement** (`INSERT … ON CONFLICT DO UPDATE`), so requests at the same moment are counted one after
  another by the row's lock.
- **If the database cannot count**, the copy counts in memory and logs `rate_limit.shared_count_failed`. A limit is never
  the reason a request fails.
- **The table is `UNLOGGED`.** A database crash, or a hosted database going to sleep, empties it. That costs at most one
  window of counting, and a count does not wait for the disk.
- **Rows hold no id or address**, only the hashed key, the count and when the window ends. Expired rows are deleted about
  once an hour while there is traffic.

The log de-duplication is per process, so N copies may each log a blocked bucket once.

A shared cache such as Redis becomes worth its cost when `default` has to hold across copies too, or when counting shows
up in the database's load. `RateLimitStorage` is then the only thing to change.

## Testing

- **One switch.** `api/test/integration/jest-integration.setup.ts` sets `RATE_LIMIT_ENABLED=false`, so every
  integration suite runs unthrottled with no per-suite overrides. With the switch off the guards return before
  touching storage, which also means no throttler timers are left pending.
- **Opting back in.** `api/test/integration/rate-limit.integration.spec.ts` overrides the config provider through
  `createTestApp`'s existing hook, with small limits:

  ```ts
  createTestApp((builder) => builder.overrideProvider(rateLimitConfig.KEY).useValue({ enabled: true, ... }));
  ```

  It covers the 429 envelope and `Retry-After`, per-user keying, the pre-auth IP tier, the skip path, and
  `TRUST_PROXY` on and off.

- **On a real Postgres**, `api/test/db/rate-limits.db.spec.ts` sends requests to two copies at the same moment and checks that
  exactly the limit passes.
- **Unit tests** build the guards directly with a fake `ThrottlerStorage`
  (`rate-limit.guard.spec.ts`): tier resolution, user vs IP keying, per-route buckets, skip, disabled. Config
  parsing, the rejection logger, the OpenAPI documenter, and the filter's `code` passthrough have their own specs.
- Unit tests of controllers or services are unaffected: guards only exist in a booted app.

`RATE_LIMIT_ENABLED=false` is also available as an operational kill switch.
