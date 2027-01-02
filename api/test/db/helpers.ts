/**
 * Shared setup for the opt-in Postgres suites (`pnpm run test:db`). Each suite
 * makes its own users under a "dbtest|<suite>|" provider sub and its own
 * events, and deletes them afterwards; the notifications suite's
 * empty-database guard and cleanup cover leftovers of a killed run.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { randomUUID } from "crypto";
import { AccessLevel, PhotoStatus, PlatformRole, Prisma, PrismaClient } from "generated/prisma/client";
import { ApiException } from "src/common/errors/api.exception";
import { EventDecision, eventLossAfter } from "src/moderation/platform/event-loss";
import { newestEventReportAt } from "src/moderation/platform/event-state";
import { PlatformAccountDeletionService } from "src/moderation/platform/platform-account-deletion.service";
import { buildPhotoS3Key } from "src/photos/photos.constants";
import { AccountDeletionPrepService } from "src/users/account-deletion-prep.service";
import { UsersService } from "src/users/users.service";

export const dbUrl = process.env.DB_TEST_DATABASE_URL;

/** `describe` when a database is set, `describe.skip` with a warning naming the suite when not. */
export const describeDbSuite = (suite: string): jest.Describe => {
  if (!dbUrl) {
    console.warn(`Skipped the ${suite} suite: set DB_TEST_DATABASE_URL to a migrated Postgres database to run it.`);
  }
  return dbUrl ? describe : describe.skip;
};

/** A client with its own pool, as a separate API instance would have. */
export const newClient = (): PrismaClient =>
  new PrismaClient({ adapter: new PrismaPg({ connectionString: dbUrl as string }) });

/**
 * The client with `change` run once, right after its first `operation` on
 * `model` (the first with such arguments, given `when`) has returned: what
 * another request does between a read and the write that follows it. Works
 * inside the client's transactions too.
 */
export const changedAfter = (
  client: PrismaClient,
  model: Prisma.ModelName,
  operation: string,
  change: () => Promise<unknown>,
  when: (args: { where?: object }) => boolean = () => true,
): unknown => {
  let changed = false;
  return client.$extends({
    query: {
      async $allOperations({ model: calledModel, operation: called, args, query }) {
        const result: unknown = await query(args);
        if (calledModel === model && called === operation && !changed && when(args as { where?: object })) {
          changed = true;
          await change();
        }
        return result;
      },
    },
  });
};

/**
 * A client whose `change` runs once, right after its first statement that
 * matches `sql`. Prisma reads a relation with a second statement, so this is
 * what another request does between a row and its relation, which changedAfter
 * can't reach: it waits for both.
 */
export const clientChangedMidRead = (sql: RegExp, change: () => Promise<unknown>): PrismaClient => {
  const adapter = new PrismaPg({ connectionString: dbUrl as string });
  const connect = adapter.connect.bind(adapter) as typeof adapter.connect;
  let changed = false;
  adapter.connect = async () => {
    const connection = await connect();
    const queryRaw = connection.queryRaw.bind(connection) as typeof connection.queryRaw;
    connection.queryRaw = async (query) => {
      const result = await queryRaw(query);
      if (!changed && sql.test(query.sql)) {
        changed = true;
        await change();
      }
      return result;
    };
    return connection;
  };
  return new PrismaClient({ adapter });
};

/** What a request answered: "succeeded", its error code, or the error itself when it has none. */
export const outcomeOf = (request: Promise<unknown>): Promise<unknown> =>
  request.then(
    () => "succeeded",
    (error: unknown): unknown => (error instanceof ApiException ? error.code : error),
  );

/** The account as a moderator's page shows it at this moment. A deleted one has no page. */
export const accountAsShown = async (prisma: PrismaClient, id: string) => ({
  suspendedAt: (await prisma.user.findUnique({ where: { id }, select: { suspendedAt: true } }))?.suspendedAt ?? null,
});

/** The event as a moderator's page shows it at this moment, before they restore it or end its review. */
export const eventAsShown = async (prisma: PrismaClient, id: string, decision: EventDecision) => {
  const event = await prisma.event.findUnique({ where: { id }, select: { suspendedAt: true, underReviewAt: true } });
  const loss = await eventLossAfter(prisma, id, decision);
  return {
    suspendedAt: event?.suspendedAt ?? null,
    underReviewAt: event?.underReviewAt ?? null,
    loss,
    newestEventReportAt: await newestEventReportAt(prisma, id),
  };
};

/** The report as a moderator's page shows it at this moment, for an action that isn't about an old page. */
export const reportAsShown = (prisma: PrismaClient, id: string) => prisma.report.findUniqueOrThrow({ where: { id } });

/** Until this many requests wait for a row another one has locked. */
export const untilSomeWait = async (prisma: PrismaClient, count: number): Promise<void> => {
  for (let tries = 0; tries < 100; tries++) {
    const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`;
    if (waiting >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Never saw ${count} waiting.`);
};

/** Until one request waits for a row another one has locked. */
export const untilOneWaits = (prisma: PrismaClient): Promise<void> => untilSomeWait(prisma, 1);

export const quietLogger = () => ({
  setContext: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
});

/** An onboarded user under the suite's provider-sub prefix. */
export const createUser = async (client: PrismaClient, subPrefix: string): Promise<string> => {
  const id = randomUUID();
  await client.user.create({
    data: {
      id,
      providerSub: `${subPrefix}${id}`,
      details: { create: { username: `dbt${id.slice(0, 8)}`, name: "Db test" } },
    },
  });
  return id;
};

/** A time zone where it is around noon now, for a test about something else than the hours pushes go out. */
export const noonZone = (): string => {
  const west = new Date().getUTCHours() - 12;
  return `Etc/GMT${west < 0 ? west : `+${west}`}`;
};

/** An event on the latest FREE plan, open since now unless the overrides say otherwise. */
export const createEvent = async (
  client: PrismaClient,
  overrides: Partial<Prisma.EventUncheckedCreateInput> = {},
): Promise<string> => {
  const plan = await client.plan.findFirstOrThrow({ where: { code: "FREE" }, orderBy: { version: "desc" } });
  const id = overrides.id ?? randomUUID();
  await client.event.create({
    data: {
      id,
      title: "Db test",
      date: new Date(),
      invitationUrl: `dbtest-${id}`,
      planId: plan.id,
      timezone: "UTC",
      galleryOpensAt: new Date(),
      ...overrides,
    },
  });
  return id;
};

export const addMember = (client: PrismaClient, eventId: string, userId: string, accessLevel: AccessLevel) =>
  client.eventAccess.create({ data: { eventId, userId, accessLevel } });

/** A photo row in the event, READY unless the overrides say otherwise. */
export const createPhoto = async (
  client: PrismaClient,
  eventId: string,
  addedById: string,
  overrides: Partial<Prisma.PhotoUncheckedCreateInput> = {},
): Promise<string> => {
  const id = overrides.id ?? randomUUID();
  await client.photo.create({
    data: {
      id,
      eventId,
      addedById,
      s3Key: buildPhotoS3Key(eventId, id),
      contentType: "image/jpeg",
      sizeBytes: 1024,
      status: PhotoStatus.READY,
      ...overrides,
    },
  });
  return id;
};

/** A moderator who was added as staff. They have an app account only if one is made with this `providerSub`. */
export const createModerator = async (client: PrismaClient, subPrefix: string) => {
  const id = randomUUID();
  const providerSub = `${subPrefix}${id}`;
  await client.staff.create({ data: { id, providerSub, name: "Db test", role: PlatformRole.MODERATOR } });
  return { id, providerSub };
};

/**
 * Puts the app user on the platform's team, or takes them off it with null. They
 * sign in to both with the same identity, and their staff id is their user id, as
 * for everyone who had the role on their account. staff-accounts.db.spec.ts has
 * those who were added as staff and have two different ids.
 */
export const setRole = async (client: Prisma.TransactionClient, userId: string, role: PlatformRole | null) => {
  if (!role) {
    await client.staff.update({ where: { id: userId }, data: { disabledAt: new Date() } });
    return;
  }
  const { providerSub } = await client.user.findUniqueOrThrow({ where: { id: userId } });
  await client.staff.upsert({
    where: { id: userId },
    create: { id: userId, providerSub, name: "Db test", role },
    update: { role, disabledAt: null },
  });
};

/**
 * Deletes the suite's events (their reports first, which an event delete would only orphan), its staff with the
 * reports they closed, and its users.
 */
export const cleanUp = async (
  client: Prisma.TransactionClient,
  eventIds: string[],
  subPrefix: string,
): Promise<void> => {
  await client.report.deleteMany({ where: { eventId: { in: eventIds } } });
  await client.event.deleteMany({ where: { id: { in: eventIds } } });
  const theirs = { providerSub: { startsWith: subPrefix } };
  await client.report.deleteMany({ where: { resolvedByStaff: theirs } });
  await client.eventBan.deleteMany({ where: { bannedByStaff: theirs } });
  await client.carriedBan.deleteMany({ where: { bannedByStaff: theirs } });
  await client.staff.deleteMany({ where: theirs });
  await client.user.deleteMany({ where: theirs });
};

/**
 * The account deletion as the API wires it, on this client. Auth0, Apple and
 * S3 are stubs; `auth0.deleteUser` may be made to fail, to stop it halfway.
 */
export const accountDeletionOn = (client: unknown, logger = quietLogger()) => {
  const auth0 = { deleteUser: jest.fn<Promise<void>, [string]>().mockResolvedValue(undefined) };
  const preflight = { assertCanFinish: jest.fn().mockResolvedValue(undefined) };
  const outbox = {
    enqueuePurge: jest.fn(),
    enqueueRekey: jest.fn(),
    drain: jest.fn().mockResolvedValue({ done: 0, failed: 0, givenUp: 0 }),
  };
  const users = new UsersService(
    client as never,
    auth0 as never,
    new AccountDeletionPrepService(client as never, outbox as never, logger as never),
    preflight as never,
    { revokeBeforeAuth0Delete: jest.fn().mockResolvedValue(undefined) } as never,
    outbox as never,
    logger as never,
  );
  return { auth0, preflight, outbox, users, platform: new PlatformAccountDeletionService(client as never, users) };
};
