# Testing

This document covers **unit** and **integration** tests for the Everglow API (Jest + Nest Testing + Supertest). True end-to-end tests against real dependencies are planned; they are not in the tree yet (see [Future: E2E](#future-e2e)).

## Layers at a glance

| Layer             | Where                  | Naming                  | What it exercises                                                      | External deps                      |
| ----------------- | ---------------------- | ----------------------- | ---------------------------------------------------------------------- | ---------------------------------- |
| Unit              | Colocated under `src/` | `*.spec.ts`             | One class or pure function                                             | Mocked (Prisma, S3, logger, …)     |
| Integration       | `test/integration/`    | `*.integration.spec.ts` | Full Nest app over HTTP (routing, pipes, guards, CASL)                 | Prisma/Auth/S3 still mocked        |
| Database (opt-in) | `test/db/`             | `*.db.spec.ts`          | Raw SQL and concurrency: claims, `SKIP LOCKED`, leases, advisory locks | A real, empty Postgres; Expo faked |
| E2E (planned)     | TBD under `test/`      | TBD                     | Critical workflows only                                                | Real services — **no mocks**       |

```sh
pnpm test                 # unit (src/**/*.spec.ts)
pnpm run test:cov         # unit + coverage
pnpm run test:integration # integration suite
DB_TEST_DATABASE_URL=postgresql://… pnpm run test:db # database suite (opt-in)
```

CI runs `test:cov`, then `test:integration`, then build, and the database suite in a job of its own against an empty
Postgres. See `.github/workflows/ci.yml`. Locally the database suite is opt-in: without `DB_TEST_DATABASE_URL` it skips
and says so.

### Database suite

Every other suite mocks Prisma, so SQL that only a real Postgres can judge (`FOR UPDATE SKIP LOCKED`, lease
equality on `timestamp(3)`, advisory locks, two instances racing) is checked here, with separate connection pools
standing in for separate API instances. Run it before changing the notification sender's claims or settles,
device registration ([notifications.md](../../docs/notifications.md) §6), how confirm refuses a second copy of a
photo ([uploads.md](../../docs/uploads.md#the-same-photo-twice)), the account-deletion claim
([account-deletion.md](../../docs/account-deletion.md) §4), the username change limit, onboarding and first
sign-in provisioning, how joins, leaves, role changes and event deletes answer when another request got there
first, how verdicts, holds, suspensions, photo deletes, gallery closes, the hourly report check, the evidence job
and account deletion meet each other
([moderation.md](../../docs/moderation.md) §7 and §9), what the audit log records (§8), how refused plan limits are counted
([event-quotas.md](../../docs/event-quotas.md#counting-refusals)), or how scheduled jobs are kept to one instance ([alerting.md](./alerting.md#scheduler-heartbeats)).

1. Create an **empty** database, never a dev or shared one: the suite sends (to a fake Expo) every due
   notification in it, and refuses to start if it holds any account it did not create. Another project's Postgres
   may already be on that port, so check first: `psql <that url> -c '\dt'` must find no tables.
2. `DATABASE_URL=<that url> pnpm exec prisma migrate deploy`
3. `DB_TEST_DATABASE_URL=<that url> pnpm run test:db`

The script runs Jest with `--experimental-vm-modules`, which the Prisma client needs to load its query compiler.

#### Who may do what: the access matrix

`test/db/access-matrix.db.spec.ts` boots the whole app and asks every route over HTTP as every kind of caller, with the
event in every state. Only S3 and Auth0's management API are fakes. For each answer it checks the status and code, that a
refused request changed nothing, and that the answer carries nothing its reader may not have.

- **A new route** needs a row in `access-matrix/matrix-routes.ts`; the suite fails until it has one. The row names the
  answer by group (`outsiders`, `members`, `organizers`, `everyone`) or by single caller, and under `when` only what
  changes in a closed, suspended or other event.
- **A rule that changes** changes its row in the same pull request, next to [moderation.md](../../docs/moderation.md) or
  whichever doc states it.
- **A route under `/admin`** takes only the dashboard's tokens, so its row names the `dashboard…` callers; every other
  route refuses them without a word in its row. `moderator` is a moderator holding a phone app token.
- **Something only some people may be sent** (a link, a name, an id) goes in `access-matrix/matrix-secrets.ts`, and is
  then looked for in every answer.

Run it alone with `pnpm run test:db access-matrix`; it takes about a minute.

---

## Unit tests

**Location:** next to the code under test, e.g. `src/users/users.service.spec.ts` beside `users.service.ts`.

**Scope:** one service, mapper, ability helper, or util. Prefer a narrow Nest `TestingModule` with only the providers under test, or no Nest module for pure functions.

**Typical pattern:**

- Stub `PrismaService` with `mockDeep<PrismaClient>()` from `jest-mock-extended`.
- Stub `PinoLogger` and other collaborators with `useValue` (see [logging conventions](./logging-conventions.md#7-testing-services-that-log)).
- Assert business rules, thrown Nest exceptions, and Prisma call shapes — not HTTP status codes or response envelopes.

Unit tests stay fast and local so feature folders can grow without pulling in the whole app graph.

### Transactions: assert outcomes, not `$transaction`

When several writes must commit or roll back together, prefer a **behavioral** check over asserting that the code called `$transaction` or passed the same `tx` client around:

- **Success:** every intended effect is present after the unit finishes.
- **Mid-failure:** make a later write throw and assert earlier writes did not stick (or that a later run can still retry the whole unit). One failure near the end is enough; you do not need a rollback case per statement.

Spying on `$transaction` / `tx` alone can miss real bugs: a call that still uses the outer `prisma` client beside `tx`, a helper inside the callback that opens its own connection, or a caught and swallowed error that prevents rollback. Those pass a membership assert and fail in production.

When isolation, locks, or real rollback matter, put that behavioral check in `test/db/` against Postgres instead of deepening the Prisma mock.

---

## Integration tests

**Location:** `test/integration/` (not colocated under `src/`).

**Naming:** `*.integration.spec.ts` so they use a separate Jest config (`test/integration/jest-integration.json`) and never run under `pnpm test`.

### Why “integration” (not E2E)

These suites boot the real `AppModule`, apply `configureApp()`, and hit the HTTP server with Supertest. That integrates:

- controllers and DTOs / validation pipes
- auth guard wiring (via a test JWT guard)
- CASL abilities
- response envelope / error shaping
- module wiring across features

They are **not** end-to-end against production-like infrastructure. `createTestApp()` still overrides Prisma (and often S3) with mocks; Auth0/JWKS are stubbed in `jest-integration.setup.ts`, and the scheduled jobs are stopped once the app is up, so none fires during a test. The app listens on 127.0.0.1 for the whole suite: left to Supertest, each request would open a port on all interfaces, and macOS may pick one that another program holds on 127.0.0.1, which then answers with its own 404. A failing integration test means the Nest HTTP stack or wiring broke — not that the database or S3 misbehaved.

### Why under `test/` instead of colocated

Integration specs share one boot path and helpers (`createTestApp`, auth fixtures, domain fixtures). Keeping them under `test/integration/`:

- avoids co-locating a full-app harness next to every feature folder
- keeps a single Jest root, setup file, and env stubs for the suite
- mirrors Nest’s usual `test/` layout and makes the “heavier than unit” boundary obvious in CI and locally

Feature-owned **unit** specs stay colocated. Shared integration fixtures live in `test/integration/helpers/`.

### Layout

| Path                                              | Role                                                       |
| ------------------------------------------------- | ---------------------------------------------------------- |
| `test/integration/*.integration.spec.ts`          | HTTP suites (users, events, photos, moderation, app smoke) |
| `test/integration/helpers/create-test-app.ts`     | Boots `AppModule`, swaps JWT guard + Prisma mock           |
| `test/integration/helpers/*fixtures.ts`           | Tokens, users, events, photos payloads                     |
| `test/integration/helpers/test-jwt-auth.guard.ts` | Maps Bearer tokens → test users                            |
| `test/integration/jest-integration.json`          | Jest config for this suite only                            |
| `test/integration/jest-integration.setup.ts`      | Env stubs + Auth0/passport mocks                           |

**Sample:** `users.integration.spec.ts` posts to onboarding/profile routes with `authHeader()`, stubs Prisma return values, and asserts status codes plus the `{ data, meta }` envelope.

When a suite needs an extra override (e.g. mock `S3Service`), pass a `configureModule` callback into `createTestApp`.

Rate limiting is switched off for the whole suite in `jest-integration.setup.ts` (`RATE_LIMIT_ENABLED=false`), so no suite needs to think about it; `rate-limit.integration.spec.ts` opts back in. See [rate limiting](../../docs/rate-limiting.md#testing).

---

## Choosing a layer

| You are changing…                         | Prefer                                                  |
| ----------------------------------------- | ------------------------------------------------------- |
| Service logic, mappers, abilities, utils  | Unit (`*.spec.ts`)                                      |
| Route contract, authz, validation, wiring | Integration (`*.integration.spec.ts`)                   |
| A race, claim or lock only Postgres shows | Database (`test/db`)                                    |
| Rare, high-value path across real deps    | Future E2E (do not duplicate unit/integration coverage) |

Do not re-assert the same service branches in integration that unit tests already cover in depth. Integration should prove the HTTP boundary and cross-cutting stack.

---

## Future: E2E

We plan a thin E2E layer that runs **without mocks** against real dependencies (database, and other externals as needed). Goals:

- Cover a small set of **critical workflows** (happy paths and a few failure modes that only show up with real I/O).
- **Not** replay the full unit/integration matrix — E2E is slow and would dominate CI latency if it grew unchecked.
- Live under `test/` (separate from integration), with its own Jest (or runner) config and scripts.

Until that suite exists, treat integration as the top of the automated pyramid for the API.
