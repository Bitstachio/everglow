# Everglow Admin

The staff dashboard for Everglow, a shared photo album app: reports, accounts, events and how the product is doing. It also holds the team's issue tracker.

It is still growing: today you can decide reports, look up accounts and events, and see how the app is doing.

## Run it

You need Node 24 and pnpm. pnpm switches to the version this repo asks for.

```bash
pnpm install
cp .env.example .env.local   # then fill it in
pnpm dev                     # http://localhost:3100
```

## Commands

| Command             | What it does                                     |
| ------------------- | ------------------------------------------------ |
| `pnpm dev`          | Runs the dashboard and reloads on change         |
| `pnpm check`        | Format, lint, types, tests and build, as CI does |
| `pnpm format`       | Formats every file                               |
| `pnpm test`         | Runs the tests                                   |
| `pnpm typecheck`    | Checks the types                                 |
| `pnpm api:generate` | Rebuilds the API client from the API's spec      |
| `pnpm db:up`        | Starts the tracker's Postgres in Docker          |
| `pnpm db:migrate`   | Brings that database up to date                  |
| `pnpm db:seed`      | Fills an empty local tracker with made-up issues |
| `pnpm test:db`      | Runs the tests that need a real Postgres         |

The API client is built from `../api/openapi/openapi.json`. `openapi-ts.config.ts` says which routes it covers. When a change to the API changes it, CI fails until `pnpm api:generate` ran and its result is committed.

## Environment variables

The server checks these when it starts and names any that are missing or wrong. A build needs none of them.

| Variable              | What it is                                                                                                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EVERGLOW_API_URL`    | Base URL of the Everglow API                                                                                                                                                     |
| `APP_BASE_URL`        | Where this dashboard runs, with no path                                                                                                                                          |
| `AUTH0_DOMAIN`        | The Auth0 tenant, without `https://`                                                                                                                                             |
| `AUTH0_CLIENT_ID`     | The dashboard's own Auth0 application                                                                                                                                            |
| `AUTH0_CLIENT_SECRET` | That application's secret                                                                                                                                                        |
| `AUTH0_AUDIENCE`      | The Everglow API's identifier in Auth0                                                                                                                                           |
| `AUTH0_SECRET`        | Encrypts the session cookie and marks the keys of AI agents as ours: 64 hex characters, different in each environment. Changing it signs everyone out and ends every agent’s key |
| `WORK_DATABASE_URL`   | Optional. The issue tracker's own Postgres                                                                                                                                       |

The dashboard's and the API's URLs must be `https`, except on `localhost`.

## Signing in

Staff sign in with Google, through Auth0. The API then decides who gets in: `GET /admin/me` refuses anyone who isn't a moderator or an admin.

- **Every page and route needs a session.** `proxy.ts` runs before all of them, and the few exceptions are named in `lib/auth/guard.ts`. A new page is protected without doing anything.
- **Every staff page also starts with `requireStaff()`**, which asks the API again on the server.
- **The issue tracker's pages start with `requireWork()` instead**, because it also lets in people who may use only the tracker. They see nothing else, and [docs/work-model.md](docs/work-model.md) says who they are. These pages live in `app/(work)/`, apart from the staff pages in `app/(staff)/`.
- **The access token stays on the server**, inside an encrypted cookie that scripts can't read.
- **A session ends** after an hour without use, and after 12 hours at most. Its cookie is renewed every 5 minutes and not on every request, so the hour can be up to 5 minutes shorter, never longer (`lib/auth/session-limits.ts`).

### Auth0

The dashboard has its own application in the Everglow tenant, apart from the phone app's:

- Type: Regular Web Application, with the Authorization Code grant only
- Allowed Callback URLs: `<APP_BASE_URL>/auth/callback`
- Allowed Logout URLs: `<APP_BASE_URL>/sign-in`
- Connections: Google only
- API access: user access to the Everglow API, and no refresh tokens

[docs/deploy.md](docs/deploy.md) says where to find each of these.

## The issue tracker's database

The tracker keeps the team's issues in a small Postgres of its own. It holds nothing about the app's users and never connects to the app's database. [docs/work-model.md](docs/work-model.md) explains what is in it.

Everything else runs without it: with no `WORK_DATABASE_URL`, the sidebar has no Work section. On your own machine, with Docker:

```bash
pnpm db:up        # Postgres on port 5434
# in .env.local: WORK_DATABASE_URL=postgresql://work:work@127.0.0.1:5434/work
pnpm db:migrate
pnpm db:seed      # optional: made-up people, projects and issues
```

- **To change a table,** edit `prisma/schema.prisma`, run `pnpm prisma migrate dev --name <what-changed>` and commit both. Never edit a migration that is on `main`. The client in `features/work/generated/` is made from the schema by the install, `dev`, `typecheck`, `build` and `test:db`, and isn't committed.
- **`pnpm test:db`** makes a separate database, `work_test`, on the same server and deletes it on the next run. Set `WORK_TEST_SERVER_URL` to use another local server.
- **A deployed database** needs an address ending in `?sslmode=verify-full`, so the server's certificate is checked, and `pnpm db:migrate` run before a version that needs it goes online.

## AI agents

Claude Code, Cursor and other tools that speak MCP can read and change issues at `/mcp`, each with a key that acts for one person. [docs/mcp.md](docs/mcp.md) explains how to connect one, what is checked, and what whoever deploys the dashboard has to set.

## Putting it online

[docs/deploy.md](docs/deploy.md) goes through it step by step: Auth0, the database on Neon, Vercel, and every deploy after the first.

## Working on it

Read [AGENTS.md](AGENTS.md) first for the dashboard's code, screen and data rules. Branches, commits and pull requests follow the guides in the repository root.

## License

None. The code is public to read, and all rights are reserved.
