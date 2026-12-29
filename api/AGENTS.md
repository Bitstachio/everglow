# API

[The root map](../AGENTS.md) has the guides for every task. Run these from `api/` with pnpm 11.25.0.

## Check a change

```sh
pnpm run format:check && pnpm run lint && pnpm run typecheck && pnpm run openapi:check
pnpm test && pnpm run test:integration && pnpm run test:db
```

In CI, the integration and database tests fail more often than the unit tests. The database suite skips itself without a database: [set one up](docs/testing.md#database-suite), or say in the PR that you didn't run it.

## Read before you…

- run the API: [Local setup](docs/local-setup.md)
- write a test: [Testing](docs/testing.md)
- throw an error: [Error codes](docs/api-exceptions.md)
- log something, or change what is logged: [Logging](docs/logging-conventions.md) and [Alerting](docs/alerting.md)

## Often forgotten

- A new route needs a row in [the access matrix](docs/testing.md#who-may-do-what-the-access-matrix).
- A changed route or DTO needs a new spec and [new clients](../.context/pr-description-generator.md#notes) in the same PR.
- A change in behavior changes its page in [`docs/`](../docs/) too.
