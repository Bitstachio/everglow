/**
 * Removing the identical copies of a removed image, against a real Postgres:
 * the row locks every other suite mocks. Two removals of the same image at
 * the same time (a verdict and the hash backfill, say) must both finish, with
 * one report per copy. Opt-in, and not in CI:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own events and reports and deletes them afterwards. S3 is a
 * stub.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { randomBytes, randomUUID } from "crypto";
import { AccessLevel, PhotoStatus, PrismaClient, ReportStatus } from "generated/prisma/client";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { MemberlessEventPurgeService } from "src/moderation/evidence/memberless-event-purge.service";
import { buildPhotoS3Key } from "src/photos/photos.constants";
import { addMember, changedAfter, cleanUp, createEvent, createUser, untilOneWaits } from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|copies-removed|";

const url = process.env.DB_TEST_DATABASE_URL;

if (!url) {
  console.warn(
    "Skipped the identical copies suite: set DB_TEST_DATABASE_URL to a migrated Postgres database to run it.",
  );
}
const describeDb = url ? describe : describe.skip;

const COPIES = 5;
const newClient = () => new PrismaClient({ adapter: new PrismaPg({ connectionString: url as string }) });
const quietLogger = () => ({ setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() });

/** The client with a pause after each report it writes, so two removals are inside their transactions together. */
const slowReports = (client: PrismaClient) =>
  client.$extends({
    query: {
      report: {
        async create({ args, query }) {
          const created = await query(args);
          await new Promise((resolve) => setTimeout(resolve, 40));
          return created;
        },
      },
    },
  });

/** The hash of the bytes a key holds now, as S3 would read them. */
const hashOfFile = jest.fn<Promise<string>, [string]>();

/** The two services as the app wires them, each holding the other. */
const servicesOn = (client: PrismaClient) => {
  const prisma = slowReports(client) as never;
  const s3 = {
    copyObject: jest.fn().mockResolvedValue({ sha256: null }),
    sha256OfObject: hashOfFile,
    deleteObject: jest.fn().mockResolvedValue(undefined),
    deleteObjects: jest.fn((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] })),
  } as never;
  const config = { getOrThrow: (key: string) => (key === "moderation.evidenceJobBatchSize" ? 50 : 365) } as never;
  const copies = new IdenticalCopiesService(prisma, s3, config, undefined as never, quietLogger() as never);
  const evidence = new EvidenceService(prisma, s3, config, quietLogger() as never, copies);
  Object.assign(copies, { evidenceService: evidence });
  return { copies, evidence };
};

describeDb("identical copies against Postgres", () => {
  const a = newClient();
  const b = newClient();
  // Set before anything is created, so a failed setup can never leave the cleanup without a filter.
  const eventId = randomUUID();
  let sha256: string;
  let removedReportId: string;

  beforeAll(async () => {
    const plan = await a.plan.findFirstOrThrow({ where: { code: "FREE" }, orderBy: { version: "desc" } });
    await a.event.create({
      data: {
        id: eventId,
        title: "Identical copies",
        date: new Date(),
        invitationUrl: `dbtest-identical-${eventId}`,
        planId: plan.id,
        timezone: "UTC",
        galleryOpensAt: new Date(),
      },
    });
    // The daily job deletes an event nobody is in.
    await addMember(a, eventId, await createUser(a, SUB_PREFIX), AccessLevel.ORGANIZER);
  });

  // A removed intimate image, and copies of it that are still up.
  beforeEach(async () => {
    sha256 = randomBytes(32).toString("hex");
    const report = await a.report.create({
      data: {
        eventId,
        eventTitle: "Identical copies",
        targetType: "PHOTO",
        reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
        queue: "PLATFORM",
        status: ReportStatus.ACTIONED,
        closedReason: "PHOTO_REMOVED",
        closedByRole: "PLATFORM",
        resolvedAt: new Date(),
        evidence: { create: { sha256 } },
      },
    });
    removedReportId = report.id;
    await a.photo.createMany({
      data: Array.from({ length: COPIES }, () => {
        const id = randomUUID();
        return {
          id,
          eventId,
          s3Key: buildPhotoS3Key(eventId, id),
          contentType: "image/jpeg",
          sizeBytes: 1024,
          status: PhotoStatus.READY,
          sha256,
        };
      }),
    });
  });

  afterEach(async () => {
    await a.photo.deleteMany({ where: { eventId } });
    // A deleted event leaves its reports behind without its id.
    await a.report.deleteMany({ where: { OR: [{ eventId }, { evidence: { sha256 } }] } });
  });

  afterAll(async () => {
    await cleanUp(a, [eventId], SUB_PREFIX);
    await Promise.all([a.$disconnect(), b.$disconnect()]);
  });

  const copiesUp = () => a.photo.count({ where: { sha256 } });
  const copyReports = () => a.report.count({ where: { eventId, id: { not: removedReportId } } });

  it("lets the daily job delete an event nobody is in while a copy is removed from it", async () => {
    const config = { getOrThrow: () => 50 };
    const purge = { purgeObjects: jest.fn() };
    const emptyEventId = await createEvent(a);
    const id = randomUUID();
    await a.photo.createMany({
      data: {
        id,
        eventId: emptyEventId,
        s3Key: buildPhotoS3Key(emptyEventId, id),
        contentType: "image/jpeg",
        sizeBytes: 1024,
        status: PhotoStatus.READY,
        sha256,
      },
    });
    const job = new MemberlessEventPurgeService(b as never, purge as never, config as never, quietLogger() as never);
    let deleted: Promise<unknown> = Promise.resolve();
    // The photos are locked, their reports aren't written yet.
    const removing = changedAfter(
      a,
      undefined as never,
      "$queryRaw",
      async () => {
        deleted = job.run().catch((error: unknown) => error);
        await untilOneWaits(a);
      },
      (args) => /Photo[^]*FOR UPDATE/.test(JSON.stringify(args)),
    );

    const closed = await servicesOn(removing as PrismaClient).copies.removeCopies([removedReportId]);

    expect(closed).toHaveLength(COPIES + 1);
    expect(await deleted).toHaveProperty("memberlessEventsDeleted");
    expect(await a.event.count({ where: { id: emptyEventId } })).toBe(0);
  });

  it("lets two removals of the same image run at once: both finish, with one report per copy", async () => {
    const closed = await Promise.all([
      servicesOn(a).copies.removeCopies([removedReportId]),
      servicesOn(b).copies.removeCopies([removedReportId]),
    ]);

    expect(closed.flat()).toHaveLength(COPIES);
    await expect(copiesUp()).resolves.toBe(0);
    await expect(copyReports()).resolves.toBe(COPIES);
  });

  describe("a cover and a profile picture", () => {
    const uploadId = randomUUID();
    let userId: string;

    beforeEach(async () => {
      hashOfFile.mockImplementation(() => Promise.resolve(sha256));
      await a.photo.deleteMany({ where: { eventId } });
      userId = await createUser(a, SUB_PREFIX);
      await a.event.update({
        where: { id: eventId },
        data: { coverS3Key: `event-covers/${eventId}/${uploadId}`, coverSha256: sha256, coverUpdatedById: userId },
      });
      await a.userDetails.update({
        where: { userId },
        data: { avatarS3Key: `avatars/${userId}/${uploadId}`, avatarSha256: sha256 },
      });
    });

    const imagesNow = async () => ({
      cover: (await a.event.findUniqueOrThrow({ where: { id: eventId } })).coverS3Key,
      avatar: (await a.userDetails.findUniqueOrThrow({ where: { userId } })).avatarS3Key,
    });
    const linkedReports = () =>
      a.report.findMany({
        where: { id: { not: removedReportId }, evidence: { sha256 } },
        orderBy: { targetType: "asc" },
        select: { targetType: true, eventId: true, reportedUserId: true, status: true, closedReason: true },
      });

    it("go once when two removals run at the same time, each under its own report", async () => {
      await Promise.all([
        servicesOn(a).copies.removeCopies([removedReportId]),
        servicesOn(b).copies.removeCopies([removedReportId]),
      ]);

      expect(await imagesNow()).toEqual({ cover: null, avatar: null });
      const closed = { status: "ACTIONED", closedReason: "PHOTO_REMOVED" };
      expect(await linkedReports()).toEqual([
        { targetType: "MEMBER", eventId: null, reportedUserId: userId, ...closed },
        { targetType: "EVENT", eventId, reportedUserId: null, ...closed },
      ]);
    });

    it("are found by the evidence job when an earlier removal left them up", async () => {
      await servicesOn(a).evidence.runEvidenceJob();

      expect(await imagesNow()).toEqual({ cover: null, avatar: null });
      await expect(servicesOn(a).copies.findReportsWithCopiesLeft()).resolves.not.toContain(removedReportId);
    });

    describe("whose saved hash is of an earlier image", () => {
      // As a server version from before the hash was saved writes it: the key alone.
      const ownHash = randomBytes(32).toString("hex");
      let newer: { cover: string; avatar: string };

      beforeEach(async () => {
        newer = { cover: `event-covers/${eventId}/${randomUUID()}`, avatar: `avatars/${userId}/${randomUUID()}` };
        await a.event.update({ where: { id: eventId }, data: { coverS3Key: newer.cover } });
        await a.userDetails.update({ where: { userId }, data: { avatarS3Key: newer.avatar } });
      });

      const savedHashes = async () => [
        (await a.event.findUniqueOrThrow({ where: { id: eventId } })).coverSha256,
        (await a.userDetails.findUniqueOrThrow({ where: { userId } })).avatarSha256,
      ];
      const paths: Array<[string, () => Promise<unknown>]> = [
        ["the removal", () => servicesOn(a).copies.removeCopies([removedReportId])],
        ["confirm and the backfill", () => servicesOn(a).evidence.removeKnownImages([sha256])],
        ["the evidence job", () => servicesOn(a).evidence.runEvidenceJob()],
      ];

      it.each(paths)("stay, with their own hash saved, in %s", async (_, remove) => {
        hashOfFile.mockResolvedValue(ownHash);

        await remove();

        expect(await imagesNow()).toEqual(newer);
        expect(await savedHashes()).toEqual([ownHash, ownHash]);
        expect(await linkedReports()).toEqual([]);
      });

      it.each(paths)("stay when their file can't be read, in %s, and are looked at again", async (_, remove) => {
        hashOfFile.mockRejectedValue(new Error("s3 down"));

        await remove();

        expect(await imagesNow()).toEqual(newer);
        expect(await linkedReports()).toEqual([]);
        await expect(servicesOn(a).copies.findReportsWithCopiesLeft()).resolves.toContain(removedReportId);
      });
    });

    it("stay when their image was replaced meanwhile", async () => {
      const newer = { cover: `event-covers/${eventId}/${randomUUID()}`, avatar: `avatars/${userId}/${randomUUID()}` };
      const replacing = changedAfter(a, "UserDetails", "findMany", async () => {
        await b.userDetails.update({ where: { userId }, data: { avatarS3Key: newer.avatar, avatarSha256: null } });
      });
      const both = changedAfter(replacing as PrismaClient, "Event", "findMany", async () => {
        await b.event.update({ where: { id: eventId }, data: { coverS3Key: newer.cover, coverSha256: null } });
      });

      await servicesOn(both as PrismaClient).copies.removeCopies([removedReportId]);

      expect(await imagesNow()).toEqual(newer);
      expect(await linkedReports()).toEqual([]);
    });
  });

  it("removes in the evidence job the copies that an earlier removal left up", async () => {
    const { copies, evidence } = servicesOn(a);
    await expect(copies.findReportsWithCopiesLeft()).resolves.toContain(removedReportId);

    await evidence.runEvidenceJob();

    await expect(copiesUp()).resolves.toBe(0);
    await expect(copyReports()).resolves.toBe(COPIES);
    await expect(copies.findReportsWithCopiesLeft()).resolves.not.toContain(removedReportId);
  });
});
