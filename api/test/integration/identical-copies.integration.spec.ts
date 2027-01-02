import { INestApplication } from "@nestjs/common";
import { Prisma, PrismaClient } from "generated/prisma/client";
import { Server } from "http";
import { DeepMockProxy, mockReset } from "jest-mock-extended";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { buildPhotoS3Key } from "src/photos/photos.constants";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import request from "supertest";
import { authHeader } from "./helpers/auth.fixtures";
import { createTestApp } from "./helpers/create-test-app";
import { TEST_EVENT_ID } from "./helpers/events.fixtures";
import { signInAsStaff, DISMISS_AS_PLATFORM, TEST_REPORT_ID, buildReport } from "./helpers/moderation.fixtures";
import { TEST_PHOTO_ID, withPhotoDerivatives } from "./helpers/photos.fixtures";
import { TEST_USER_ID, buildUserWithDetails } from "./helpers/users.fixtures";

/**
 * Actioning an intimate-image or child-safety photo report removes its
 * identical copies in other events (docs/moderation.md §7). Runs the real
 * EvidenceService, which the other suites replace, so the copies' evidence
 * path is the one in production.
 */
describe("Identical copies of a removed image (integration)", () => {
  const OTHER_EVENT_ID = "eeeeeeee-1111-4222-8333-eeeeeeeeeeee";
  const COPY_PHOTO_ID = "ffffffff-1111-4222-8333-ffffffffffff";
  const COPY_UPLOADER_ID = "abababab-1111-4222-8333-abababababab";
  const LINKED_REPORT_ID = "acacacac-1111-4222-8333-acacacacacac";
  const sha256 = "9f".repeat(32);
  const originalKey = buildPhotoS3Key(TEST_EVENT_ID, TEST_PHOTO_ID);
  const copyKey = buildPhotoS3Key(OTHER_EVENT_ID, COPY_PHOTO_ID);
  const evidenceKey = (reportId: string, key: string) => `evidence/${reportId}/${key}`;

  let app: INestApplication;
  let prisma: DeepMockProxy<PrismaClient>;
  let httpServer: Server;
  const s3Service = {
    copyObject: jest.fn(),
    deleteObject: jest.fn(),
    deleteObjects: jest.fn(),
    sha256OfObject: jest.fn(),
    getPresignedDownloadUrl: jest.fn(),
  };

  const ncii = buildReport({
    reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
    queue: "PLATFORM",
    escalationReasons: ["INTIMATE_IMAGE"],
  });
  const evidenceRow = (reportId: string, objectS3Key: string | null) => ({
    id: `ev-${reportId}`,
    reportId,
    objectS3Key,
    contentType: "image/jpeg",
    sizeBytes: 2048,
    evidenceS3Key: null,
    sha256: null,
    quarantinedAt: null,
    quarantineFailedAt: null,
    subjectUserId: null,
    subjectUsername: null,
    createdAt: new Date(),
  });

  beforeAll(async () => {
    const context = await createTestApp((builder) =>
      builder
        .overrideProvider(S3Service)
        .useValue(s3Service)
        .overrideProvider(EvidenceService)
        .useClass(EvidenceService),
    );
    app = context.app;
    prisma = context.prisma;
    httpServer = app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    mockReset(prisma);
    // Nobody is a moderator, so no report is kept for a verdict of its own.
    prisma.staff.findMany.mockResolvedValue([]);
    for (const mock of Object.values(s3Service)) mock.mockReset();
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
    // The copies' rows are locked before they are removed; none is gone yet.
    prisma.$queryRaw.mockImplementation(((_sql: TemplateStringsArray, ids?: Prisma.Sql) =>
      Promise.resolve(Array.isArray(ids?.values) ? ids.values.map((id) => ({ id })) : [])) as never);
    signInAsStaff(prisma);
    prisma.user.findUnique.mockResolvedValue(buildUserWithDetails() as never);
    prisma.userDetails.findUnique.mockResolvedValue({ username: "copier" } as never);
    s3Service.copyObject.mockResolvedValue({ sha256 });
    s3Service.deleteObject.mockResolvedValue(undefined);
    s3Service.deleteObjects.mockImplementation((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] }));

    // The report acted on, and the photo it is about.
    prisma.report.findUnique.mockResolvedValue({
      ...ncii,
      evidence: evidenceRow(TEST_REPORT_ID, originalKey),
    } as never);
    prisma.photo.findUnique.mockResolvedValue({ id: TEST_PHOTO_ID, s3Key: originalKey } as never);
    prisma.report.updateManyAndReturn.mockResolvedValueOnce([
      { ...ncii, status: "ACTIONED", closedReason: "PHOTO_REMOVED", closedByRole: "PLATFORM" },
    ]);
    prisma.report.updateManyAndReturn.mockResolvedValue([]);
    prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
    prisma.reportEvidence.updateMany.mockResolvedValue({ count: 1 });
    // The removed image's snapshot, hashed by S3 when it was quarantined.
    prisma.report.findMany.mockResolvedValue([
      {
        id: TEST_REPORT_ID,
        reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
        resolvedByStaffId: TEST_USER_ID,
        resolvedById: null,
        holdUntil: null,
        holdReason: null,
        evidence: { id: `ev-${TEST_REPORT_ID}`, sha256, objectS3Key: null },
      },
    ] as never);
    // One identical copy, in another event.
    prisma.photo.findMany.mockResolvedValue([
      {
        id: COPY_PHOTO_ID,
        eventId: OTHER_EVENT_ID,
        s3Key: copyKey,
        contentType: "image/jpeg",
        sizeBytes: 2048,
        addedById: COPY_UPLOADER_ID,
        event: { title: "Another roll" },
      },
    ] as never);
    // No cover or profile picture has it.
    prisma.event.findMany.mockResolvedValue([]);
    prisma.userDetails.findMany.mockResolvedValue([]);
    prisma.report.create.mockResolvedValue({ id: LINKED_REPORT_ID } as never);
    const discardable = [
      { reportId: TEST_REPORT_ID, key: originalKey },
      { reportId: LINKED_REPORT_ID, key: copyKey },
    ].map(({ reportId, key }) => ({
      id: `ev-${reportId}`,
      reportId,
      evidenceS3Key: evidenceKey(reportId, key),
      sha256,
    }));
    // Evidence lookups: by the key a delete is about to remove, then for the discard.
    prisma.reportEvidence.findMany.mockImplementation(((args: { where: Record<string, { in: string[] }> }) => {
      if (args.where.objectS3Key) {
        const keys = args.where.objectS3Key.in;
        if (keys.includes(copyKey)) return Promise.resolve([evidenceRow(LINKED_REPORT_ID, copyKey)]);
        return Promise.resolve([evidenceRow(TEST_REPORT_ID, originalKey)]);
      }
      return Promise.resolve(discardable);
    }) as never);
    prisma.reportEvidence.findUnique.mockImplementation(((args: { where: { id: string } }) =>
      Promise.resolve({
        ...discardable.find((row) => row.id === args.where.id),
        report: { reason: "NON_CONSENSUAL_INTIMATE_IMAGE", holdUntil: null },
      })) as never);
  });

  it("removes every identical copy in other events, each with its own evidence, when the image is removed", async () => {
    await request(httpServer)
      .patch(`/${API_GLOBAL_PREFIX}/admin/reports/${TEST_REPORT_ID}`)
      .set(authHeader())
      .send({ action: "REMOVE_PHOTO" })
      .expect(200);

    // Copies are looked up by the removed image's hash, across every event.
    expect(prisma.photo.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { sha256, status: "READY" } }));
    // The copy gets a linked report, actioned by the same moderator, with a snapshot of the copy.
    expect(prisma.report.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        eventId: OTHER_EVENT_ID,
        eventTitle: "Another roll",
        photoId: COPY_PHOTO_ID,
        reportedUserId: COPY_UPLOADER_ID,
        reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
        status: "ACTIONED",
        closedReason: "PHOTO_REMOVED",
        closedByRole: "PLATFORM",
        resolvedById: null,
        resolvedByStaffId: TEST_USER_ID,
      }) as unknown,
      select: { id: true },
    });
    expect(prisma.reportEvidence.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ reportId: LINKED_REPORT_ID, objectS3Key: copyKey }) as unknown,
    });
    expect(prisma.reportEvidence.update).toHaveBeenCalledWith({
      where: { reportId: LINKED_REPORT_ID },
      data: { sha256 },
    });
    // The copy's row goes at once, so it is gone from every list, count and thumbnail.
    expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [COPY_PHOTO_ID] } } });
    // Its object is copied to evidence under the linked report before it is deleted, renditions included.
    expect(s3Service.copyObject).toHaveBeenCalledWith(copyKey, evidenceKey(LINKED_REPORT_ID, copyKey));
    expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(copyKey));
    const copyQuarantine = s3Service.copyObject.mock.calls.findIndex(([source]) => source === copyKey);
    const copyDelete = s3Service.deleteObjects.mock.calls.findIndex(([keys]) => (keys as string[])[0] === copyKey);
    expect(s3Service.copyObject.mock.invocationCallOrder[copyQuarantine]).toBeLessThan(
      s3Service.deleteObjects.mock.invocationCallOrder[copyDelete],
    );
    // As with the original, an intimate image's evidence copy is then deleted; only its hash stays.
    expect(prisma.reportEvidence.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ reportId: { in: [TEST_REPORT_ID, LINKED_REPORT_ID] } }) as unknown,
      }),
    );
    expect(s3Service.deleteObject).toHaveBeenCalledWith(evidenceKey(TEST_REPORT_ID, originalKey));
    expect(s3Service.deleteObject).toHaveBeenCalledWith(evidenceKey(LINKED_REPORT_ID, copyKey));
    expect(prisma.reportEvidence.update).toHaveBeenCalledWith({
      where: { id: `ev-${LINKED_REPORT_ID}` },
      data: { evidenceS3Key: null, objectS3Key: null, quarantineFailedAt: null },
    });
  });

  describe("of a removed child-safety image", () => {
    const filedHoldUntil = new Date(Date.now() + 200 * 24 * 60 * 60 * 1000);
    const childSafety = buildReport({
      reason: "CHILD_SAFETY",
      queue: "PLATFORM",
      escalationReasons: ["CHILD_SAFETY"],
      holdUntil: filedHoldUntil,
      holdReason: "CHILD_SAFETY",
    });

    beforeEach(() => {
      prisma.report.findUnique.mockResolvedValue({
        ...childSafety,
        evidence: evidenceRow(TEST_REPORT_ID, originalKey),
      } as never);
      prisma.report.updateManyAndReturn.mockReset();
      prisma.report.updateManyAndReturn
        .mockResolvedValueOnce([
          { ...childSafety, status: "ACTIONED", closedReason: "PHOTO_REMOVED", closedByRole: "PLATFORM" },
        ])
        .mockResolvedValue([]);
      prisma.report.findMany.mockResolvedValue([
        {
          id: TEST_REPORT_ID,
          reason: "CHILD_SAFETY",
          resolvedById: TEST_USER_ID,
          holdUntil: filedHoldUntil,
          holdReason: "CHILD_SAFETY",
          evidence: { id: `ev-${TEST_REPORT_ID}`, sha256, objectS3Key: null },
        },
      ] as never);
      // discardImages asks for actioned intimate-image reports on the image: none here.
      prisma.reportEvidence.findMany.mockImplementation(((args: { where: Record<string, { in: string[] }> }) => {
        if (args.where.objectS3Key) {
          const keys = args.where.objectS3Key.in;
          if (keys.includes(copyKey)) return Promise.resolve([evidenceRow(LINKED_REPORT_ID, copyKey)]);
          return Promise.resolve([evidenceRow(TEST_REPORT_ID, originalKey)]);
        }
        return Promise.resolve([]);
      }) as never);
    });

    it("removes every identical copy under a held child-safety report, and keeps its evidence", async () => {
      const before = Date.now();
      await request(httpServer)
        .patch(`/${API_GLOBAL_PREFIX}/admin/reports/${TEST_REPORT_ID}`)
        .set(authHeader())
        .send({ action: "REMOVE_PHOTO" })
        .expect(200);

      // Only a platform removal of a photo counts.
      expect(prisma.report.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [{ id: { in: [TEST_REPORT_ID] } }, expect.objectContaining({ status: "ACTIONED" }) as unknown],
          },
        }),
      );
      expect(prisma.photo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { sha256, status: "READY" } }),
      );
      const created = prisma.report.create.mock.calls[0][0] as { data: Record<string, unknown> };
      expect(created.data).toMatchObject({
        eventId: OTHER_EVENT_ID,
        photoId: COPY_PHOTO_ID,
        reportedUserId: COPY_UPLOADER_ID,
        reporterId: null,
        reason: "CHILD_SAFETY",
        queue: "PLATFORM",
        escalationReasons: ["CHILD_SAFETY"],
        status: "ACTIONED",
        closedReason: "PHOTO_REMOVED",
        holdReason: "CHILD_SAFETY",
      });
      // Held a year from the copy's removal, not from the original's filing.
      const holdUntil = (created.data.holdUntil as Date).getTime();
      expect(holdUntil).toBeGreaterThanOrEqual(before + 365 * 24 * 60 * 60 * 1000);
      expect(holdUntil).toBeGreaterThan(filedHoldUntil.getTime());
      // The copy is copied to evidence under its own report before it is deleted ...
      expect(s3Service.copyObject).toHaveBeenCalledWith(copyKey, evidenceKey(LINKED_REPORT_ID, copyKey));
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(copyKey));
      // ... and that evidence copy, like the original's, is kept for NCMEC and Cybertip.ca.
      expect(s3Service.deleteObject).not.toHaveBeenCalledWith(evidenceKey(LINKED_REPORT_ID, copyKey));
      expect(s3Service.deleteObject).not.toHaveBeenCalledWith(evidenceKey(TEST_REPORT_ID, originalKey));
      expect(prisma.reportEvidence.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ evidenceS3Key: null }) as unknown }),
      );
    });
  });

  it("removes no copies when the report is dismissed", async () => {
    prisma.report.updateManyAndReturn.mockReset();
    prisma.report.updateManyAndReturn.mockResolvedValueOnce([{ ...ncii, status: "DISMISSED" }]).mockResolvedValue([]);

    await request(httpServer)
      .patch(`/${API_GLOBAL_PREFIX}/admin/reports/${TEST_REPORT_ID}`)
      .set(authHeader())
      .send(DISMISS_AS_PLATFORM)
      .expect(200);

    expect(prisma.photo.findMany).not.toHaveBeenCalled();
    expect(prisma.report.create).not.toHaveBeenCalled();
  });
});
