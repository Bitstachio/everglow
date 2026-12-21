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
import { PhotoStatus, PrismaClient, ReportStatus } from "generated/prisma/client";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { buildPhotoS3Key } from "src/photos/photos.constants";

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

/** The two services as the app wires them, each holding the other. */
const servicesOn = (client: PrismaClient) => {
  const prisma = slowReports(client) as never;
  const s3 = {
    copyObject: jest.fn().mockResolvedValue({ sha256: null }),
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
    await a.report.deleteMany({ where: { eventId } });
  });

  afterAll(async () => {
    await a.event.deleteMany({ where: { id: eventId } });
    await Promise.all([a.$disconnect(), b.$disconnect()]);
  });

  const copiesUp = () => a.photo.count({ where: { sha256 } });
  const copyReports = () => a.report.count({ where: { eventId, id: { not: removedReportId } } });

  it("lets two removals of the same image run at once: both finish, with one report per copy", async () => {
    const closed = await Promise.all([
      servicesOn(a).copies.removeCopies([removedReportId]),
      servicesOn(b).copies.removeCopies([removedReportId]),
    ]);

    expect(closed.flat()).toHaveLength(COPIES);
    await expect(copiesUp()).resolves.toBe(0);
    await expect(copyReports()).resolves.toBe(COPIES);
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
