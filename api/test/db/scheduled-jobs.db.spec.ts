/**
 * Scheduled jobs on two API instances at once, against a real Postgres: every
 * instance fires every cron, and the job lock must let one of them run. The
 * evidence job and the photo hash backfill both remove copies of a removed
 * image: two runs at once find the same copy, and one fails on the rows the
 * other deletes, with the rest of its work undone. S3 is a stub. Opt-in, and
 * not in CI:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * The jobs work through the whole database, so assertions only look at this
 * suite's event.
 */
import {
  AccessLevel,
  PrismaClient,
  ReportActorRole,
  ReportClosedReason,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { EvidenceScheduler } from "src/moderation/evidence/evidence.scheduler";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { PhotoHashBackfillScheduler } from "src/photos/photo-hash-backfill.scheduler";
import { PhotoHashBackfillService } from "src/photos/photo-hash-backfill.service";
import { JobLockService } from "src/prisma/job-lock.service";
import {
  addMember,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  dbUrl,
  describeDbSuite,
  newClient,
  quietLogger,
} from "./helpers";

const SUB_PREFIX = "dbtest|jobs|";
const HOUR_MS = 60 * 60 * 1000;
const REMOVED_IMAGE = "d1".repeat(32);

const describeDb = describeDbSuite("scheduled jobs");

const config = {
  get: () => true,
  getOrThrow: (key: string) =>
    ({
      DATABASE_URL: dbUrl,
      "moderation.evidenceJobBatchSize": 200,
      "moderation.reportRetentionDays": 365,
      "photos.hashBackfillBatchSize": 100,
    })[key],
};

/** Stands in for S3: every object has the removed image's bytes. */
const fakeS3 = {
  sha256OfObject: jest.fn(() => Promise.resolve(REMOVED_IMAGE)),
  copyObject: jest.fn(() => Promise.resolve({ sha256: REMOVED_IMAGE })),
  deleteObject: jest.fn(() => Promise.resolve()),
  deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] })),
};

/** The client with a pause after each photo lookup, so two runs at once both find a photo before either removes it. */
const slowLookups = (client: PrismaClient) =>
  client.$extends({
    query: {
      photo: {
        async findMany({ args, query }) {
          const photos = await query(args);
          await new Promise((resolve) => setTimeout(resolve, 300));
          return photos;
        },
      },
    },
  });

/** One API instance: its own connections, its own job lock and the two jobs. */
const newInstance = () => {
  const client = newClient();
  const prisma = slowLookups(client) as never;
  const lock = new JobLockService(config as never);
  const logger = quietLogger();
  const evidence: EvidenceService = new EvidenceService(
    prisma,
    fakeS3 as never,
    config as never,
    logger as never,
    {
      findRemovedImages: (hashes: string[], now: Date) => copies.findRemovedImages(hashes, now),
      removeCopies: (ids: string[], now: Date) => copies.removeCopies(ids, now),
      findReportsWithCopiesLeft: (now: Date) => copies.findReportsWithCopiesLeft(now),
    } as never,
  );
  const copies = new IdenticalCopiesService(prisma, fakeS3 as never, config as never, evidence, logger as never);
  const backfill = new PhotoHashBackfillService(prisma, fakeS3 as never, evidence, config as never, logger as never);
  const memberless = { run: () => Promise.resolve({ memberlessEventsDeleted: 0, memberlessEventsKept: 0 }) };
  return {
    evidenceJob: new EvidenceScheduler(evidence, memberless as never, lock, config as never, logger as never),
    hashBackfill: new PhotoHashBackfillScheduler(backfill, lock, config as never, logger as never),
    errors: () => logger.error.mock.calls as unknown[][],
    /** What each completed run logged: its counts, or that it ran elsewhere. */
    heartbeats: (event: string) =>
      logger.info.mock.calls
        .map(([fields]) => fields as Record<string, unknown>)
        .filter((fields) => fields.event === event),
    close: () => Promise.all([client.$disconnect(), lock.onApplicationShutdown()]),
  };
};

describeDb("scheduled jobs on two instances against Postgres", () => {
  const db = newClient();
  const a = newInstance();
  const b = newInstance();
  let eventId: string;
  let uploaderId: string;
  let removalId: string;

  beforeAll(async () => {
    uploaderId = await createUser(db, SUB_PREFIX);
    eventId = await createEvent(db);
    await addMember(db, eventId, uploaderId, AccessLevel.PARTICIPANT);
  });

  // An intimate image the platform removed yesterday, on a hold that ran out an hour ago.
  beforeEach(async () => {
    const removal = await db.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        targetType: ReportTargetType.PHOTO,
        reportedUserId: uploaderId,
        reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE,
        queue: ReportQueue.PLATFORM,
        status: ReportStatus.ACTIONED,
        closedReason: ReportClosedReason.PHOTO_REMOVED,
        closedByRole: ReportActorRole.PLATFORM,
        resolvedAt: new Date(Date.now() - 24 * HOUR_MS),
        holdUntil: new Date(Date.now() - HOUR_MS),
        evidence: { create: { sha256: REMOVED_IMAGE } },
      },
    });
    removalId = removal.id;
  });

  afterEach(async () => {
    await db.report.deleteMany({ where: { eventId } });
    await db.photo.deleteMany({ where: { eventId } });
  });

  afterAll(async () => {
    await cleanUp(db, [eventId], SUB_PREFIX);
    await Promise.all([db.$disconnect(), a.close(), b.close()]);
  });

  /** The reports the jobs wrote for the copies they removed. */
  const copyReports = () => db.report.count({ where: { eventId, id: { not: removalId } } });

  it.each([
    { job: "evidenceJob" as const, event: "report.evidence_job.run_completed", sha256: REMOVED_IMAGE },
    { job: "hashBackfill" as const, event: "photo.hash_backfill.run_completed", sha256: null },
  ])("runs the $job on one instance, so neither run fails over the other's photo", async ({ job, event, sha256 }) => {
    await createPhoto(db, eventId, uploaderId, { sha256 });

    await Promise.all([a[job].handleRun(), b[job].handleRun()]);

    expect([...a.errors(), ...b.errors()]).toEqual([]);
    expect(await db.photo.count({ where: { eventId } })).toBe(0);
    expect(await copyReports()).toBe(1);
    const heartbeats = [...a.heartbeats(event), ...b.heartbeats(event)];
    expect(heartbeats).toHaveLength(2);
    expect(heartbeats.filter((heartbeat) => heartbeat.ranElsewhere)).toHaveLength(1);

    // The lock went with the run: the next one finds new work on either instance.
    await createPhoto(db, eventId, uploaderId, { sha256 });
    await a[job].handleRun();
    await createPhoto(db, eventId, uploaderId, { sha256 });
    await b[job].handleRun();
    expect(await copyReports()).toBe(3);
  });
});
