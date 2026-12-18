/**
 * Shared setup for the opt-in Postgres suites (`pnpm run test:db`). Each suite
 * makes its own users under a "dbtest|<suite>|" provider sub and its own
 * events, and deletes them afterwards; the notifications suite's
 * empty-database guard and cleanup cover leftovers of a killed run.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { randomUUID } from "crypto";
import { AccessLevel, PhotoStatus, Prisma, PrismaClient } from "generated/prisma/client";
import { buildPhotoS3Key } from "src/photos/photos.constants";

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

/** Deletes the suite's events (their reports first, which an event delete would only orphan) and users. */
export const cleanUp = async (client: PrismaClient, eventIds: string[], subPrefix: string): Promise<void> => {
  await client.report.deleteMany({ where: { eventId: { in: eventIds } } });
  await client.event.deleteMany({ where: { id: { in: eventIds } } });
  await client.user.deleteMany({ where: { providerSub: { startsWith: subPrefix } } });
};
