/**
 * Who the caller is, as every signed-in request asks, against a real Postgres:
 * the unit suites mock the query, so only here does it decide who has
 * onboarded. Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { randomUUID } from "crypto";
import { PrismaClient } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EVENT_ACTIONS, EVENT_SUBJECT } from "src/events/events.abilities";
import { UsersService } from "src/users/users.service";
import { cleanUp, createUser, dbUrl, describeDbSuite, quietLogger } from "./helpers";

const SUB_PREFIX = "dbtest|caller|";

const describeDb = describeDbSuite("caller lookup");

describeDb("the caller lookup against Postgres", () => {
  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: dbUrl as string }),
    log: [{ emit: "event", level: "query" }],
  });
  let queries = 0;
  client.$on("query", () => queries++);

  const abilities = new AbilityFactory(client as never);

  afterAll(async () => {
    await cleanUp(client, [], SUB_PREFIX);
    await client.$disconnect();
  });

  it("lets only a caller with a profile do anything, in one query", async () => {
    const onboarded = await createUser(client, SUB_PREFIX);
    const { id: notOnboarded } = await client.user.create({ data: { providerSub: `${SUB_PREFIX}${randomUUID()}` } });

    for (const [callerId, allowed] of [
      [onboarded, true],
      [notOnboarded, false],
      [randomUUID(), false],
    ] as const) {
      queries = 0;
      const ability = await abilities.createForCaller(callerId);

      expect(ability.can(EVENT_ACTIONS.READ, EVENT_SUBJECT)).toBe(allowed);
      expect(ability.rules.length > 0).toBe(allowed);
      expect(queries).toBe(1);
    }
  });

  it("finds the account of a token in one query, with what the guard refuses on", async () => {
    const id = await createUser(client, SUB_PREFIX);
    const suspendedAt = new Date("2026-06-10T12:00:00.000Z");
    const { providerSub, createdAt } = await client.user.update({ where: { id }, data: { suspendedAt } });
    const none = {} as never;
    const users = new UsersService(client as never, none, none, none, none, none, quietLogger() as never);
    const issuedAfterCreate = Math.ceil(createdAt.getTime() / 1000) + 1;

    queries = 0;
    await expect(users.resolveByProviderSub(providerSub, issuedAfterCreate)).resolves.toMatchObject({
      id,
      suspendedAt,
      deletionStartedAt: null,
    });
    expect(queries).toBe(1);
  });
});
