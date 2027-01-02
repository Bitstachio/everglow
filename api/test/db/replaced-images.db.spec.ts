/**
 * Replacing or removing a reported profile picture or cover against a real
 * Postgres (docs/image-uploads.md §3): its evidence copy is made before its
 * file goes, whatever comes first. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db replaced-images
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own users and events and deletes them afterwards. S3 and the
 * logger are stubs; the evidence services are real.
 */
import { randomUUID } from "node:crypto";
import { AccessLevel, ReportReason } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EventCoverOrphanSource } from "src/events/event-cover-orphan-source";
import { EventCoverService } from "src/events/event-cover.service";
import { EventsService } from "src/events/events.service";
import { ImageUploadService } from "src/images/image-upload.service";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { ReportsService } from "src/moderation/reports.service";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { UserAvatarOrphanSource } from "src/users/user-avatar-orphan-source";
import { UserAvatarService } from "src/users/user-avatar.service";
import { UsersService } from "src/users/users.service";
import {
  addMember,
  changedAfter,
  cleanUp,
  createEvent,
  createUser,
  describeDbSuite,
  newClient,
  outcomeOf,
  quietLogger,
  untilOneWaits,
} from "./helpers";

const SUB_PREFIX = "dbtest|replaced-images|";

describeDbSuite("replaced images")("replacing a reported image against Postgres", () => {
  const a = newClient();
  const b = newClient();
  const eventIds: string[] = [];
  let eventId: string;
  let organizerId: string;
  let memberId: string;
  let reporterId: string;

  const s3 = {
    headObject: () =>
      Promise.resolve({ exists: true, contentType: "image/jpeg", sizeBytes: 10, lastModified: new Date() }),
    sha256OfObject: () => Promise.reject(new Error("no hash")),
    copyObject: jest.fn().mockResolvedValue({ sha256: null }),
    deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] as { key: string }[] })),
  };
  const config = { getOrThrow: (key: string) => (key === "moderation.evidenceJobBatchSize" ? 50 : 365) };
  const noCopies = {
    findRemovedImages: () => Promise.resolve(new Map()),
    removeCopies: () => Promise.resolve([]),
    findReportsWithCopiesLeft: () => Promise.resolve([]),
  };
  const nothing = {} as never;
  const evidenceOn = (prisma: unknown) =>
    new EvidenceService(prisma as never, s3 as never, config as never, quietLogger() as never, noCopies as never);
  const imagesOn = (prisma: unknown) => {
    const evidence = evidenceOn(prisma);
    const purge = new PhotoPurgeService(s3 as never, evidence, quietLogger() as never);
    return new ImageUploadService(s3 as never, evidence, noCopies as never, purge, quietLogger() as never);
  };
  const reportsOn = (prisma: unknown) =>
    new ReportsService(
      prisma as never,
      new AbilityFactory(prisma as never),
      new PhotoVisibilityService(prisma as never),
      s3 as never,
      nothing,
      evidenceOn(prisma),
      {
        notifyReportToCheck: () => Promise.resolve(0),
        kick: () => undefined,
      } as never,
      config as never,
      quietLogger() as never,
    );

  const images = {
    "profile picture": {
      change: (prisma: unknown, uploadId: string | null): Promise<unknown> => {
        const users = new UsersService(
          prisma as never,
          nothing,
          nothing,
          nothing,
          nothing,
          nothing,
          quietLogger() as never,
        );
        const avatars = new UserAvatarService(prisma as never, users, imagesOn(prisma), quietLogger() as never);
        return uploadId ? avatars.confirmUpload(memberId, uploadId) : avatars.remove(memberId);
      },
      report: (prisma: unknown, reason: ReportReason) =>
        reportsOn(prisma).reportMember(eventId, memberId, reporterId, { reason }),
      set: async () => {
        const key = `avatars/${memberId}/${randomUUID()}`;
        await a.userDetails.update({ where: { userId: memberId }, data: { avatarS3Key: key } });
        return key;
      },
      current: async () => (await a.userDetails.findUniqueOrThrow({ where: { userId: memberId } })).avatarS3Key,
      orphans: () => new UserAvatarOrphanSource(nothing, a as never, evidenceOn(a)),
    },
    cover: {
      change: (prisma: unknown, uploadId: string | null): Promise<unknown> => {
        const events = new EventsService(
          prisma as never,
          new AbilityFactory(prisma as never),
          nothing,
          nothing,
          nothing,
          nothing,
          nothing,
          nothing,
          quietLogger() as never,
        );
        const covers = new EventCoverService(prisma as never, events, imagesOn(prisma), quietLogger() as never);
        return uploadId ? covers.confirmUpload(eventId, organizerId, uploadId) : covers.remove(eventId, organizerId);
      },
      report: (prisma: unknown, reason: ReportReason) => reportsOn(prisma).reportEvent(eventId, reporterId, { reason }),
      set: async () => {
        const key = `event-covers/${eventId}/${randomUUID()}`;
        await a.event.update({ where: { id: eventId }, data: { coverS3Key: key } });
        return key;
      },
      current: async () => (await a.event.findUniqueOrThrow({ where: { id: eventId } })).coverS3Key,
      orphans: () => new EventCoverOrphanSource(nothing, a as never, evidenceOn(a)),
    },
  };
  const ways = (["profile picture", "cover"] as const).flatMap((image) =>
    (["replaced", "removed"] as const).map((way) => [image, way] as const),
  );
  const uploadFor = (way: "replaced" | "removed") => (way === "replaced" ? randomUUID() : null);
  const evidenceOf = (key: string) => a.reportEvidence.findFirst({ where: { objectS3Key: key } });

  beforeEach(async () => {
    jest.clearAllMocks();
    eventId = await createEvent(a);
    eventIds.push(eventId);
    [organizerId, memberId, reporterId] = await Promise.all([1, 2, 3].map(() => createUser(a, SUB_PREFIX)));
    await addMember(a, eventId, organizerId, AccessLevel.ORGANIZER);
    await addMember(a, eventId, memberId, AccessLevel.PARTICIPANT);
    await addMember(a, eventId, reporterId, AccessLevel.PARTICIPANT);
  });

  afterEach(async () => {
    await a.report.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanUp(a, eventIds.splice(0), SUB_PREFIX);
  });
  afterAll(() => Promise.all([a.$disconnect(), b.$disconnect()]));

  it.each(ways)(
    "a %s that is %s waits for a report being saved, and is copied before its file goes",
    async (image, way) => {
      const { set, change, report, current } = images[image];
      const key = await set();
      let changed: Promise<unknown> = Promise.resolve();
      const midway = changedAfter(b, "Report", "createManyAndReturn", async () => {
        changed = outcomeOf(change(a, uploadFor(way)));
        await untilOneWaits(b);
      });

      await report(midway, ReportReason.CHILD_SAFETY);

      expect(await changed).toBe("succeeded");
      expect(await current()).not.toBe(key);
      expect((await evidenceOf(key))?.evidenceS3Key).toContain(key);
      expect(s3.deleteObjects).toHaveBeenCalledWith([key]);
      expect(s3.copyObject.mock.invocationCallOrder[0]).toBeLessThan(s3.deleteObjects.mock.invocationCallOrder[0]);
    },
  );

  it.each(ways)("a report that comes once a %s is %s names what is there then", async (image, way) => {
    const { set, change, report, current } = images[image];
    const key = await set();
    const midway = changedAfter(a, "ReportEvidence", "findMany", () => report(b, ReportReason.CHILD_SAFETY));

    await change(midway, uploadFor(way));

    expect(await evidenceOf(key)).toBeNull();
    const [{ evidence }] = await a.report.findMany({ where: { eventId }, include: { evidence: true } });
    expect(evidence?.objectS3Key).toBe(await current());
  });

  it.each(ways)("keeps the file of a %s that is %s until the daily job has made the copy", async (image, way) => {
    const { set, change, report, orphans, current } = images[image];
    const key = await set();
    await report(a, ReportReason.CHILD_SAFETY);
    s3.copyObject.mockRejectedValueOnce(new Error("s3 down"));

    expect(await outcomeOf(change(a, uploadFor(way)))).toBe("succeeded");

    expect(await current()).not.toBe(key);
    expect(s3.deleteObjects).not.toHaveBeenCalled();
    expect(await orphans().findReferencedKeys([key])).toEqual([key]);

    await evidenceOn(a).runEvidenceJob();

    expect((await evidenceOf(key))?.evidenceS3Key).toContain(key);
    expect(await orphans().findReferencedKeys([key])).toEqual([]);
  });

  it.each(ways)("holds no transaction while the file of a %s that is %s is copied and deleted", async (image, way) => {
    const { set, change, report } = images[image];
    await set();
    await report(a, ReportReason.CHILD_SAFETY);
    const open: unknown[] = [];
    const look = async () =>
      open.push(
        ...(await b.$queryRaw<unknown[]>`
          SELECT "pid" FROM pg_stat_activity
          WHERE "datname" = current_database() AND "pid" <> pg_backend_pid() AND "xact_start" IS NOT NULL
            AND "backend_type" = 'client backend'`),
      );
    s3.copyObject.mockImplementationOnce(() => look().then(() => ({ sha256: null })));
    s3.deleteObjects.mockImplementationOnce((keys) => look().then(() => ({ deleted: keys, failed: [] })));

    await change(a, uploadFor(way));

    expect(s3.copyObject).toHaveBeenCalled();
    expect(s3.deleteObjects).toHaveBeenCalled();
    expect(open).toEqual([]);
  });
});
