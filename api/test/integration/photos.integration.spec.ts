import { prismaQuery } from "@casl/prisma";
import { INestApplication, InternalServerErrorException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Photo, Prisma, PrismaClient } from "generated/prisma/client";
import { Server } from "http";
import { DeepMockProxy, mockReset } from "jest-mock-extended";
import { resolveApiErrorMessage } from "src/common/errors/api-error-codes";
import { hashRequestDetails } from "src/common/request-keys/request-keys";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService, REMOVED_IMAGE_REPORTS } from "src/moderation/evidence/identical-copies.service";
import { PhotoHashBackfillService } from "src/photos/photo-hash-backfill.service";
import { buildPhotoS3Key } from "src/photos/photos.constants";
import { encodeKeysetCursor } from "src/common/pagination/keyset-cursor";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import request from "supertest";
import { expectApiError, expectOnlyApiError } from "./helpers/expect-api-error";
import { BAD_REQUEST_CODE, FORBIDDEN_CODE, INTERNAL_ERROR_CODE, NOT_FOUND_CODE } from "src/common/errors/http.errors";
import { TEST_OTHER_ACCESS_TOKEN, TEST_OTHER_USER_ID, TEST_TARGET_USER_ID, authHeader } from "./helpers/auth.fixtures";
import { TEST_REPORT_ID } from "./helpers/moderation.fixtures";
import { buildFreePlan } from "./helpers/plans.fixtures";
import { TestAppContext, createTestApp } from "./helpers/create-test-app";
import {
  TEST_EVENT_ID,
  buildEvent,
  buildOrganizerAccess,
  buildParticipantAccess,
  buildViewerAccess,
} from "./helpers/events.fixtures";
import {
  TEST_OTHER_PHOTO_ID,
  TEST_PHOTO_ID,
  TEST_SIGNED_DISPLAY_URL,
  TEST_SIGNED_GET_URL,
  TEST_SIGNED_PUT_URL,
  TEST_SIGNED_THUMBNAIL_URL,
  buildPhoto,
  expectedPhotoResponse,
  signedPhotoUrl,
  withPhotoDerivatives,
} from "./helpers/photos.fixtures";
import { TEST_NOW, TEST_USER_ID, buildUserWithDetails } from "./helpers/users.fixtures";

const uploadUrlsPath = (eventId = TEST_EVENT_ID) => `/${API_GLOBAL_PREFIX}/events/${eventId}/photos/upload-urls`;
const confirmPath = (eventId = TEST_EVENT_ID) => `/${API_GLOBAL_PREFIX}/events/${eventId}/photos/confirm`;
const photosListPath = (eventId = TEST_EVENT_ID) => `/${API_GLOBAL_PREFIX}/events/${eventId}/photos`;
const photoPath = (photoId = TEST_PHOTO_ID) => `/${API_GLOBAL_PREFIX}/photos/${photoId}`;

type WrappedResponse<T> = {
  data: T;
  meta: { timestamp: string; path: string };
};

type ErrorResponse = {
  message?: string;
  meta: { timestamp: string; path: string };
};

type UploadSlotBody = { photoId: string; uploadUrl: string; expiresAt: string };
type ConfirmResultBody = { photoId: string; status: string; existingPhotoId?: string };
type PhotoBody = {
  id: string;
  eventId: string;
  addedById: string;
  url: string;
  thumbnailUrl: string;
  displayUrl: string | null;
  contentType: string;
  createdAt: string;
};
type PhotoListBody = { items: PhotoBody[]; nextCursor: string | null };

describe("PhotosController (integration)", () => {
  let app: INestApplication;
  let prisma: DeepMockProxy<PrismaClient>;
  let evidence: TestAppContext["evidence"];
  let httpServer: Server;

  const s3Service = {
    getBucket: jest.fn(),
    putObject: jest.fn(),
    deleteObjects: jest.fn(),
    headObject: jest.fn(),
    getPresignedUploadUrl: jest.fn(),
    getPresignedDownloadUrl: jest.fn(),
    sha256OfObject: jest.fn(),
  };
  const sha256 = "5e".repeat(32);

  const eventWithAccess = (access: ReturnType<typeof buildOrganizerAccess>[]) => ({
    ...buildEvent(),
    eventAccesses: access,
    _count: { eventAccesses: 5 },
  });

  const photoWithAccess = (
    access: ReturnType<typeof buildOrganizerAccess>[],
    overrides: Parameters<typeof buildPhoto>[0] = {},
  ) => ({
    ...buildPhoto(overrides),
    event: eventWithAccess(access),
  });

  beforeAll(async () => {
    const context = await createTestApp((builder) => builder.overrideProvider(S3Service).useValue(s3Service));
    app = context.app;
    prisma = context.prisma;
    evidence = context.evidence;
    httpServer = app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    mockReset(prisma);
    // Nobody is a moderator, so no report is kept for a verdict of its own.
    prisma.user.findMany.mockResolvedValue([]);
    // Every event is on the free plan's first version unless a test says otherwise.
    prisma.plan.findUnique.mockResolvedValue(buildFreePlan());
    prisma.plan.findFirst.mockResolvedValue(buildFreePlan());
    prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
    // An empty gallery, unless a test says otherwise.
    prisma.photo.aggregate.mockResolvedValue({ _sum: { sizeBytes: 0 } } as never);
    // Moderation defaults: no photo is over the report threshold, nobody blocked anybody, and a photo read one by one is visible.
    prisma.report.groupBy.mockResolvedValue([]);
    prisma.userBlock.findMany.mockResolvedValue([]);
    prisma.photo.count.mockResolvedValue(1);
    // Interactive transactions run their callback against the same mock client.
    prisma.$transaction.mockImplementation(async (fn) => fn(prisma));

    for (const mock of Object.values(s3Service)) mock.mockReset();
    s3Service.getPresignedUploadUrl.mockResolvedValue(TEST_SIGNED_PUT_URL);
    s3Service.getPresignedDownloadUrl.mockImplementation(({ key }: { key: string }) =>
      Promise.resolve(signedPhotoUrl(key)),
    );
    s3Service.headObject.mockResolvedValue({ exists: true, contentType: "image/jpeg", sizeBytes: 1024 });
    s3Service.deleteObjects.mockImplementation((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] }));
    s3Service.sha256OfObject.mockResolvedValue(sha256);
    // No upload matches a removed image unless a test says so.
    prisma.reportEvidence.findMany.mockResolvedValue([]);
  });

  describe("every photos route", () => {
    const notAUuid = "not-a-uuid";

    it.each([
      [
        "POST upload-urls",
        () =>
          request(httpServer)
            .post(uploadUrlsPath(notAUuid))
            .send({ files: [{ contentType: "image/jpeg", sizeBytes: 1024 }] }),
      ],
      [
        "POST confirm",
        () =>
          request(httpServer)
            .post(confirmPath(notAUuid))
            .send({ photoIds: [TEST_PHOTO_ID] }),
      ],
      ["GET list", () => request(httpServer).get(photosListPath(notAUuid))],
      ["GET one", () => request(httpServer).get(photoPath(notAUuid))],
      ["DELETE", () => request(httpServer).delete(photoPath(notAUuid))],
    ])("returns 400 for a non-UUID path id on %s, loading nothing", async (_route, send) => {
      const response = await send().set(authHeader()).expect(400);

      expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
      expect(prisma.event.findUnique).not.toHaveBeenCalled();
      expect(prisma.photo.findUnique).not.toHaveBeenCalled();
      expect(prisma.photo.findMany).not.toHaveBeenCalled();
      expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
      expect(s3Service.headObject).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });
  });

  describe("POST /events/:eventId/photos/upload-urls", () => {
    const payload = { files: [{ contentType: "image/jpeg", sizeBytes: 1024 }] };

    it("returns 201 with presigned upload slots for an organizer", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]) as never);
      prisma.photo.createMany.mockResolvedValue({ count: 1 });

      const response = await request(httpServer).post(uploadUrlsPath()).set(authHeader()).send(payload).expect(201);

      const body = response.body as WrappedResponse<UploadSlotBody[]>;
      expect(body.data).toHaveLength(1);
      expect(body.data[0].uploadUrl).toBe(TEST_SIGNED_PUT_URL);
      expect(body.data[0].photoId).toMatch(/^[0-9a-f-]{36}$/);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.photo.createMany).toHaveBeenCalledTimes(1);
      // The URL is bound to the declared shape, so S3 refuses any other body.
      expect(s3Service.getPresignedUploadUrl).toHaveBeenCalledWith(
        expect.objectContaining({ contentType: "image/jpeg", contentLength: 1024 }),
      );
    });

    it("returns 403 with EVENT_UNDER_REVIEW and mints nothing while the platform reviews the event", async () => {
      prisma.event.findUnique.mockResolvedValue({
        ...eventWithAccess([buildOrganizerAccess()]),
        underReviewAt: new Date("2026-09-20T12:00:00.000Z"),
      } as never);

      const response = await request(httpServer).post(uploadUrlsPath()).set(authHeader()).send(payload).expect(403);

      expectApiError(response.body, "EVENT_UNDER_REVIEW");
      expect(prisma.photo.createMany).not.toHaveBeenCalled();
      expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
    });

    it("returns 500 and releases the reserved rows when presigning fails", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]) as never);
      prisma.photo.createMany.mockResolvedValue({ count: 1 });
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
      s3Service.getPresignedUploadUrl.mockRejectedValue(new InternalServerErrorException("presign failed"));

      await request(httpServer).post(uploadUrlsPath()).set(authHeader()).send(payload).expect(500);

      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: [expect.stringMatching(/^[0-9a-f-]{36}$/) as string] }, status: "PENDING" },
      });
    });

    it("counts the event's gallery, not the uploader's own photos elsewhere", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]) as never);
      prisma.photo.createMany.mockResolvedValue({ count: 1 });

      await request(httpServer).post(uploadUrlsPath()).set(authHeader()).send(payload).expect(201);

      expect(prisma.photo.aggregate).toHaveBeenCalledWith({
        where: { eventId: TEST_EVENT_ID, status: { in: ["PENDING", "READY"] } },
        _sum: { sizeBytes: true },
      });
    });

    /** The key an earlier request kept for `photo`, as the database returns it. */
    const uploadKey = (key: string, photo: Photo) => ({
      userId: photo.addedById!,
      scope: "UPLOAD_SLOT",
      key,
      detailsHash: hashRequestDetails([photo.eventId, photo.contentType, photo.sizeBytes]),
      resourceId: photo.id,
      createdAt: new Date(),
    });

    it("gives a file asked for again the photo already reserved, whatever the case of its key", async () => {
      const requestKey = "0b0a4a3e-5f0c-4c57-9a35-6f1d1a5e9c11";
      const reserved = buildPhoto({ status: "PENDING", sizeBytes: 1024, createdAt: new Date() });
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]) as never);
      prisma.requestKey.findMany.mockResolvedValue([uploadKey(requestKey, reserved)]);
      prisma.photo.findMany.mockResolvedValue([reserved]);

      const response = await request(httpServer)
        .post(uploadUrlsPath())
        .set(authHeader())
        .send({ files: [{ ...payload.files[0], requestKey: requestKey.toUpperCase() }] })
        .expect(201);

      expect((response.body as WrappedResponse<UploadSlotBody[]>).data.map(({ photoId }) => photoId)).toEqual([
        reserved.id,
      ]);
      expect(prisma.photo.createMany).not.toHaveBeenCalled();
    });

    it("returns 409 for a key that names another file", async () => {
      const requestKey = "0b0a4a3e-5f0c-4c57-9a35-6f1d1a5e9c11";
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]) as never);
      const reserved = buildPhoto({ status: "PENDING", sizeBytes: 2048, createdAt: new Date() });
      prisma.requestKey.findMany.mockResolvedValue([uploadKey(requestKey, reserved)]);
      prisma.photo.findMany.mockResolvedValue([reserved]);

      const response = await request(httpServer)
        .post(uploadUrlsPath())
        .set(authHeader())
        .send({ files: [{ ...payload.files[0], requestKey }] })
        .expect(409);

      expectApiError(response.body, "UPLOAD_REQUEST_KEY_USED");
      expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
    });

    it.each([
      ["that is not a UUID", ["again"]],
      ["used for two files of one request", Array(2).fill("0b0a4a3e-5f0c-4c57-9a35-6f1d1a5e9c11") as string[]],
      [
        "used twice in different case",
        ["0b0a4a3e-5f0c-4c57-9a35-6f1d1a5e9c11", "0B0A4A3E-5F0C-4C57-9A35-6F1D1A5E9C11"],
      ],
    ])("returns 400 for a key %s", async (_name, keys) => {
      await request(httpServer)
        .post(uploadUrlsPath())
        .set(authHeader())
        .send({ files: keys.map((requestKey) => ({ ...payload.files[0], requestKey })) })
        .expect(400);
    });

    it("returns 400 for a disallowed contentType", async () => {
      await request(httpServer)
        .post(uploadUrlsPath())
        .set(authHeader())
        .send({ files: [{ contentType: "application/pdf", sizeBytes: 1024 }] })
        .expect(400);
    });

    it("returns 400 for an oversized file", async () => {
      await request(httpServer)
        .post(uploadUrlsPath())
        .set(authHeader())
        .send({ files: [{ contentType: "image/jpeg", sizeBytes: 26 * 1024 * 1024 }] })
        .expect(400);
    });

    it("returns 400 for an empty file list", async () => {
      await request(httpServer).post(uploadUrlsPath()).set(authHeader()).send({ files: [] }).expect(400);
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).post(uploadUrlsPath()).send(payload).expect(401);
    });

    it("returns 403 when the caller is a viewer", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);

      const response = await request(httpServer).post(uploadUrlsPath()).set(authHeader()).send(payload).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "VIEWER_CANNOT_UPLOAD");
    });

    it("returns 404 when the event does not exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).post(uploadUrlsPath()).set(authHeader()).send(payload).expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
    });

    it("returns 403 EVENT_STORAGE_LIMIT_REACHED when the gallery's 3 GB has no room for the batch", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]) as never);
      prisma.photo.aggregate.mockResolvedValue({ _sum: { sizeBytes: 3 * 1024 ** 3 - 512 } } as never);

      const response = await request(httpServer).post(uploadUrlsPath()).set(authHeader()).send(payload).expect(403);

      expectOnlyApiError(response.body, "EVENT_STORAGE_LIMIT_REACHED");
      expect(response.text).not.toContain(buildFreePlan().id);
      expect(response.text).not.toContain(String(3 * 1024 ** 3));
      expect(prisma.photo.createMany).not.toHaveBeenCalled();
      expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
    });

    it("returns 403 EVENT_GALLERY_CLOSED once the gallery's close time has passed", async () => {
      prisma.event.findUnique.mockResolvedValue({
        ...eventWithAccess([buildOrganizerAccess()]),
        galleryClosesAt: new Date(Date.now() - 60_000),
      } as never);

      const response = await request(httpServer).post(uploadUrlsPath()).set(authHeader()).send(payload).expect(403);

      expect(response.body).toMatchObject({ code: "EVENT_GALLERY_CLOSED" });
      expect(prisma.photo.createMany).not.toHaveBeenCalled();
    });

    it("returns 403 EVENT_GALLERY_NOT_OPEN before an upcoming event's gallery opens", async () => {
      prisma.event.findUnique.mockResolvedValue({
        ...eventWithAccess([buildOrganizerAccess()]),
        galleryOpensAt: new Date(Date.now() + 60_000),
      } as never);

      const response = await request(httpServer).post(uploadUrlsPath()).set(authHeader()).send(payload).expect(403);

      expect(response.body).toMatchObject({ code: "EVENT_GALLERY_NOT_OPEN" });
      expect(prisma.photo.createMany).not.toHaveBeenCalled();
    });

    it("returns 409 when the reservation's turn takes too long to come", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]) as never);
      prisma.$transaction.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("Unable to start a transaction in the given time.", {
          code: "P2028",
          clientVersion: "7.8.0",
        }),
      );

      const response = await request(httpServer).post(uploadUrlsPath()).set(authHeader()).send(payload).expect(409);

      const body = response.body as ErrorResponse;
      expect(body).toMatchObject({
        code: "STORAGE_RESERVATION_CONFLICT",
        message: resolveApiErrorMessage("STORAGE_RESERVATION_CONFLICT"),
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
    });

    const filesOf = (count: number) =>
      Array.from({ length: count }, () => ({ contentType: "image/jpeg", sizeBytes: 1024 }));

    const expectNothingMinted = () => {
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.photo.createMany).not.toHaveBeenCalled();
      expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
    };

    it("returns 201 with 20 slots and one reservation for a batch of exactly 20 files", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]) as never);
      prisma.photo.createMany.mockResolvedValue({ count: 20 });

      const response = await request(httpServer)
        .post(uploadUrlsPath())
        .set(authHeader())
        .send({ files: filesOf(20) })
        .expect(201);

      const body = response.body as WrappedResponse<UploadSlotBody[]>;
      expect(body.data).toHaveLength(20);
      expect(new Set(body.data.map((slot) => slot.photoId)).size).toBe(20);
      // One reservation for the whole batch, then one presigned URL per slot.
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.photo.createMany).toHaveBeenCalledTimes(1);
      const [args] = prisma.photo.createMany.mock.calls[0];
      expect(args?.data).toHaveLength(20);
      expect(s3Service.getPresignedUploadUrl).toHaveBeenCalledTimes(20);
    });

    it("returns 400 for 21 files and reserves nothing", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]) as never);

      const response = await request(httpServer)
        .post(uploadUrlsPath())
        .set(authHeader())
        .send({ files: filesOf(21) })
        .expect(400);

      expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
      expectNothingMinted();
    });

    it.each([0, -1, 1.5, "abc"])("returns 400 for a sizeBytes of %p", async (sizeBytes) => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]) as never);

      const response = await request(httpServer)
        .post(uploadUrlsPath())
        .set(authHeader())
        .send({ files: [{ contentType: "image/jpeg", sizeBytes }] })
        .expect(400);

      expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
      expectNothingMinted();
    });

    it("returns 400 when files is missing or is not an array", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]) as never);

      for (const body of [{}, { files: null }, { files: "image/jpeg" }, { files: 5 }, { files: { sizeBytes: 1024 } }]) {
        const response = await request(httpServer).post(uploadUrlsPath()).set(authHeader()).send(body).expect(400);

        expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
      }
      expectNothingMinted();
    });

    it("returns 400 for a null entry in files", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]) as never);

      const response = await request(httpServer)
        .post(uploadUrlsPath())
        .set(authHeader())
        .send({ files: [{ contentType: "image/jpeg", sizeBytes: 1024 }, null] })
        .expect(400);

      expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
      expectNothingMinted();
    });

    it("returns 400 for an unknown property at the top level or inside a file", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]) as never);

      for (const body of [
        { ...payload, addedById: TEST_OTHER_USER_ID },
        { files: [{ contentType: "image/jpeg", sizeBytes: 1024, s3Key: "photos/other" }] },
      ]) {
        const response = await request(httpServer).post(uploadUrlsPath()).set(authHeader()).send(body).expect(400);

        expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
      }
      expectNothingMinted();
    });

    it("returns 403 FORBIDDEN to a caller who is not a member, minting nothing", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([]) as never);

      const response = await request(httpServer).post(uploadUrlsPath()).set(authHeader()).send(payload).expect(403);

      expectApiError(response.body as ErrorResponse, FORBIDDEN_CODE);
      expectNothingMinted();
    });

    it("returns 403 EVENT_SUSPENDED in a suspended event, minting nothing", async () => {
      prisma.event.findUnique.mockResolvedValue({
        ...eventWithAccess([buildOrganizerAccess()]),
        suspendedAt: new Date("2026-11-01T00:00:00.000Z"),
      } as never);

      const response = await request(httpServer).post(uploadUrlsPath()).set(authHeader()).send(payload).expect(403);

      expectApiError(response.body as ErrorResponse, "EVENT_SUSPENDED");
      expectNothingMinted();
    });
  });

  describe("POST /events/:eventId/photos/confirm", () => {
    it("returns 201 with per-photo verification results", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]) as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto({ status: "PENDING" })]);
      prisma.photo.updateMany.mockResolvedValue({ count: 1 });

      const response = await request(httpServer)
        .post(confirmPath())
        .set(authHeader())
        .send({ photoIds: [TEST_PHOTO_ID, TEST_OTHER_PHOTO_ID] })
        .expect(201);

      const body = response.body as WrappedResponse<ConfirmResultBody[]>;
      expect(body.data).toEqual([
        { photoId: TEST_PHOTO_ID, status: "READY" },
        { photoId: TEST_OTHER_PHOTO_ID, status: "NOT_FOUND" },
      ]);
      // The original is read once and its hash stored with the READY flip.
      expect(s3Service.sha256OfObject).toHaveBeenCalledWith(buildPhoto().s3Key, expect.anything());
      expect(prisma.photo.updateMany).toHaveBeenCalledWith({
        where: { id: TEST_PHOTO_ID, status: "PENDING" },
        data: { status: "READY", sha256 },
      });
      // Only the caller's own slots are considered; an unknown id is not released.
      expect(prisma.photo.findMany).toHaveBeenCalledWith({
        where: { id: { in: [TEST_PHOTO_ID, TEST_OTHER_PHOTO_ID] }, eventId: TEST_EVENT_ID, addedById: TEST_USER_ID },
      });
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
    });

    it("returns 422 PHOTO_REJECTED_MATCHES_REMOVED_IMAGE for the bytes of an intimate image removed within the retention window", async () => {
      const photo = buildPhoto({ status: "PENDING" });
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]) as never);
      prisma.photo.findMany.mockResolvedValue([photo]);
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
      prisma.reportEvidence.findMany.mockResolvedValue([{ sha256, reportId: "removed-report" }] as never);

      const before = Date.now();
      const response = await request(httpServer)
        .post(confirmPath())
        .set(authHeader())
        .send({ photoIds: [TEST_PHOTO_ID] })
        .expect(422);

      expect(response.body).toMatchObject({ code: "PHOTO_REJECTED_MATCHES_REMOVED_IMAGE" });
      // Matched against removed-image reports closed within REPORT_RETENTION_DAYS, or held.
      const [lookup] = prisma.reportEvidence.findMany.mock.calls[0] as [
        { where: { report: { AND: [unknown, { OR: [{ resolvedAt: { gte: Date } }, unknown] }] } } },
      ];
      expect(lookup).toMatchObject({
        where: {
          sha256: { in: [sha256] },
          report: { AND: expect.arrayContaining([REMOVED_IMAGE_REPORTS]) as unknown },
        },
      });
      const cutoff = lookup.where.report.AND[1].OR[0].resolvedAt.gte.getTime();
      expect(before - cutoff).toBeGreaterThanOrEqual(365 * 24 * 60 * 60 * 1000 - 1000);
      expect(before - cutoff).toBeLessThan(366 * 24 * 60 * 60 * 1000);
      // The upload is discarded with its renditions and its slot released; nothing becomes READY.
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(photo.s3Key));
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: [TEST_PHOTO_ID] }, status: "PENDING" },
      });
      expect(prisma.photo.updateMany).not.toHaveBeenCalled();
    });

    describe("the bytes of a removed child-safety photo", () => {
      /** Serves the evidence lookup from one kept report, applying the query's report filter as Postgres would. */
      const removedUnder = (report: Record<string, unknown>) =>
        prisma.reportEvidence.findMany.mockImplementation(((args: { where: { report: object } }) =>
          Promise.resolve(
            prismaQuery(args.where.report as never)(report as never) ? [{ sha256, reportId: TEST_REPORT_ID }] : [],
          )) as never);
      const childSafety = {
        reason: "CHILD_SAFETY",
        targetType: "PHOTO",
        status: "ACTIONED",
        closedByRole: "PLATFORM",
        closedReason: "PHOTO_REMOVED",
        resolvedAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
        holdUntil: new Date(Date.now() + 300 * 24 * 60 * 60 * 1000),
      };

      beforeEach(() => {
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]) as never);
        prisma.photo.findMany.mockResolvedValue([buildPhoto({ status: "PENDING" })]);
        prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
      });

      it("are refused with the same 422 as an intimate image's, and discarded", async () => {
        removedUnder(childSafety);

        const response = await request(httpServer)
          .post(confirmPath())
          .set(authHeader())
          .send({ photoIds: [TEST_PHOTO_ID] })
          .expect(422);

        // Nothing in the answer says which kind of image it matched.
        expect(response.body).toMatchObject({
          code: "PHOTO_REJECTED_MATCHES_REMOVED_IMAGE",
          message: resolveApiErrorMessage("PHOTO_REJECTED_MATCHES_REMOVED_IMAGE"),
        });
        expect(JSON.stringify(response.body)).not.toMatch(/child|CHILD|report/i);
        expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(buildPhoto().s3Key));
        expect(prisma.photo.updateMany).not.toHaveBeenCalled();
      });

      it("go through when the platform deleted the whole event rather than judging the photo", async () => {
        removedUnder({ ...childSafety, closedReason: "EVENT_DELETED" });
        prisma.photo.updateMany.mockResolvedValue({ count: 1 });

        const response = await request(httpServer)
          .post(confirmPath())
          .set(authHeader())
          .send({ photoIds: [TEST_PHOTO_ID] })
          .expect(201);

        expect((response.body as WrappedResponse<ConfirmResultBody[]>).data).toEqual([
          { photoId: TEST_PHOTO_ID, status: "READY" },
        ]);
      });

      it("go through while the child-safety report is still open", async () => {
        removedUnder({ ...childSafety, status: "OPEN", closedReason: null, closedByRole: null, resolvedAt: null });
        prisma.photo.updateMany.mockResolvedValue({ count: 1 });

        await request(httpServer)
          .post(confirmPath())
          .set(authHeader())
          .send({ photoIds: [TEST_PHOTO_ID] })
          .expect(201);
      });
    });

    it("returns 201 with DUPLICATE and the photo in the event, and removes the second copy and its slot", async () => {
      const photo = buildPhoto({ status: "PENDING" });
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]) as never);
      // The caller's slots, the same rows read again under the lock, then the READY photos with these bytes.
      prisma.photo.findMany
        .mockResolvedValueOnce([photo])
        .mockResolvedValueOnce([photo])
        .mockResolvedValueOnce([{ id: TEST_OTHER_PHOTO_ID, sha256 }] as never)
        // The caller can open the one kept.
        .mockResolvedValueOnce([{ id: TEST_OTHER_PHOTO_ID }] as never);
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });

      const response = await request(httpServer)
        .post(confirmPath())
        .set(authHeader())
        .send({ photoIds: [TEST_PHOTO_ID] })
        .expect(201);

      const body = response.body as WrappedResponse<ConfirmResultBody[]>;
      expect(body.data).toEqual([
        { photoId: TEST_PHOTO_ID, status: "DUPLICATE", existingPhotoId: TEST_OTHER_PHOTO_ID },
      ]);
      // Only the caller's own READY photos in this event count: another member's copy is theirs to keep.
      expect(prisma.photo.findMany).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({
          where: { eventId: TEST_EVENT_ID, addedById: TEST_USER_ID, status: "READY", sha256: { in: [sha256] } },
        }),
      );
      expect(prisma.photo.updateMany).not.toHaveBeenCalled();
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: TEST_PHOTO_ID, status: "PENDING" } });
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(photo.s3Key));
    });

    it("returns 201 with DUPLICATE and no existingPhotoId when the uploader can't open the photo kept", async () => {
      const photo = buildPhoto({ status: "PENDING" });
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]) as never);
      prisma.photo.findMany
        .mockResolvedValueOnce([photo])
        .mockResolvedValueOnce([photo])
        .mockResolvedValueOnce([{ id: TEST_OTHER_PHOTO_ID, sha256 }] as never)
        // A report hides the one kept.
        .mockResolvedValueOnce([]);
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });

      const response = await request(httpServer)
        .post(confirmPath())
        .set(authHeader())
        .send({ photoIds: [TEST_PHOTO_ID] })
        .expect(201);

      const body = response.body as WrappedResponse<ConfirmResultBody[]>;
      expect(body.data).toEqual([{ photoId: TEST_PHOTO_ID, status: "DUPLICATE" }]);
    });

    it("returns 201 with DUPLICATE for the second of two identical files in one request", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]) as never);
      const batch = [
        buildPhoto({ status: "PENDING" }),
        buildPhoto({
          id: TEST_OTHER_PHOTO_ID,
          s3Key: buildPhotoS3Key(TEST_EVENT_ID, TEST_OTHER_PHOTO_ID),
          status: "PENDING",
        }),
      ];
      prisma.photo.findMany
        .mockResolvedValueOnce(batch)
        .mockResolvedValueOnce(batch)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: TEST_PHOTO_ID }] as never);
      prisma.photo.updateMany.mockResolvedValue({ count: 1 });
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });

      const response = await request(httpServer)
        .post(confirmPath())
        .set(authHeader())
        .send({ photoIds: [TEST_PHOTO_ID, TEST_OTHER_PHOTO_ID] })
        .expect(201);

      const body = response.body as WrappedResponse<ConfirmResultBody[]>;
      expect(body.data).toEqual([
        { photoId: TEST_PHOTO_ID, status: "READY" },
        { photoId: TEST_OTHER_PHOTO_ID, status: "DUPLICATE", existingPhotoId: TEST_PHOTO_ID },
      ]);
      expect(prisma.photo.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: TEST_OTHER_PHOTO_ID, status: "PENDING" } });
    });

    it("returns 201 with MISSING and releases the slot when nothing was uploaded", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]) as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto({ status: "PENDING" })]);
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
      s3Service.headObject.mockResolvedValue({ exists: false });

      const response = await request(httpServer)
        .post(confirmPath())
        .set(authHeader())
        .send({ photoIds: [TEST_PHOTO_ID] })
        .expect(201);

      const body = response.body as WrappedResponse<ConfirmResultBody[]>;
      expect(body.data).toEqual([{ photoId: TEST_PHOTO_ID, status: "MISSING" }]);
      expect(prisma.photo.updateMany).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: [TEST_PHOTO_ID] }, status: "PENDING" },
      });
    });

    it("returns 201 with MISMATCHED and removes the object and the slot when the upload differs", async () => {
      const photo = buildPhoto({ status: "PENDING" });
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]) as never);
      prisma.photo.findMany.mockResolvedValue([photo]);
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
      s3Service.headObject.mockResolvedValue({ exists: true, contentType: "image/jpeg", sizeBytes: 999 });

      const response = await request(httpServer)
        .post(confirmPath())
        .set(authHeader())
        .send({ photoIds: [TEST_PHOTO_ID] })
        .expect(201);

      const body = response.body as WrappedResponse<ConfirmResultBody[]>;
      expect(body.data).toEqual([{ photoId: TEST_PHOTO_ID, status: "MISMATCHED" }]);
      expect(prisma.photo.updateMany).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(photo.s3Key));
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: [TEST_PHOTO_ID] }, status: "PENDING" },
      });
    });

    it("returns 400 when photoIds contains a non-UUID value", async () => {
      await request(httpServer)
        .post(confirmPath())
        .set(authHeader())
        .send({ photoIds: ["not-a-uuid"] })
        .expect(400);
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer)
        .post(confirmPath())
        .send({ photoIds: [TEST_PHOTO_ID] })
        .expect(401);
    });

    it("returns 403 when the caller is a viewer", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);

      const response = await request(httpServer)
        .post(confirmPath())
        .set(authHeader())
        .send({ photoIds: [TEST_PHOTO_ID] })
        .expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "VIEWER_CANNOT_UPLOAD");
    });

    const expectNothingChecked = () => {
      expect(prisma.photo.findMany).not.toHaveBeenCalled();
      expect(s3Service.headObject).not.toHaveBeenCalled();
      expect(prisma.photo.updateMany).not.toHaveBeenCalled();
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
    };

    it("returns 400 for an empty photoIds array", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]) as never);

      const response = await request(httpServer)
        .post(confirmPath())
        .set(authHeader())
        .send({ photoIds: [] })
        .expect(400);

      expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
      expectNothingChecked();
    });

    it("returns 400 for 21 photoIds, checking nothing in S3", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]) as never);

      const response = await request(httpServer)
        .post(confirmPath())
        .set(authHeader())
        .send({ photoIds: Array.from({ length: 21 }, () => randomUUID()) })
        .expect(400);

      expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
      expectNothingChecked();
    });

    it("returns 400 for a missing body or an unknown property", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]) as never);

      for (const send of [
        () => request(httpServer).post(confirmPath()).set(authHeader()),
        () => request(httpServer).post(confirmPath()).set(authHeader()).send({}),
        () =>
          request(httpServer)
            .post(confirmPath())
            .set(authHeader())
            .send({ photoIds: [TEST_PHOTO_ID], addedById: TEST_OTHER_USER_ID }),
      ]) {
        const response = await send().expect(400);

        expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
      }
      expectNothingChecked();
    });

    it("returns 403 FORBIDDEN to a caller who is not a member, without a HEAD request", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([]) as never);

      const response = await request(httpServer)
        .post(confirmPath())
        .set(authHeader())
        .send({ photoIds: [TEST_PHOTO_ID] })
        .expect(403);

      expectApiError(response.body as ErrorResponse, FORBIDDEN_CODE);
      expectNothingChecked();
    });

    it("returns 201 READY for a slot minted before the event was suspended", async () => {
      prisma.event.findUnique.mockResolvedValue({
        ...eventWithAccess([buildParticipantAccess()]),
        suspendedAt: new Date("2026-11-01T00:00:00.000Z"),
      } as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto({ status: "PENDING" })]);
      prisma.photo.updateMany.mockResolvedValue({ count: 1 });

      const response = await request(httpServer)
        .post(confirmPath())
        .set(authHeader())
        .send({ photoIds: [TEST_PHOTO_ID] })
        .expect(201);

      expect((response.body as WrappedResponse<ConfirmResultBody[]>).data).toEqual([
        { photoId: TEST_PHOTO_ID, status: "READY" },
      ]);
      expect(s3Service.headObject).toHaveBeenCalledWith(buildPhoto().s3Key);
      expect(prisma.photo.updateMany).toHaveBeenCalledWith({
        where: { id: TEST_PHOTO_ID, status: "PENDING" },
        data: { status: "READY", sha256 },
      });
    });

    it("returns 201 READY for a slot minted before the gallery closed, and the list still shows nothing", async () => {
      const closedEvent = {
        ...eventWithAccess([buildParticipantAccess()]),
        galleryClosesAt: new Date(Date.now() - 60 * 1000),
      };
      prisma.event.findUnique.mockResolvedValue(closedEvent as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto({ status: "PENDING" })]);
      prisma.photo.updateMany.mockResolvedValue({ count: 1 });

      const confirmed = await request(httpServer)
        .post(confirmPath())
        .set(authHeader())
        .send({ photoIds: [TEST_PHOTO_ID] })
        .expect(201);

      expect((confirmed.body as WrappedResponse<ConfirmResultBody[]>).data).toEqual([
        { photoId: TEST_PHOTO_ID, status: "READY" },
      ]);
      expect(prisma.photo.updateMany).toHaveBeenCalledTimes(1);

      // The photo is READY now, yet a closed gallery lists nothing to anyone.
      prisma.photo.findMany.mockResolvedValue([]);
      const listed = await request(httpServer).get(photosListPath()).set(authHeader()).expect(200);

      expect((listed.body as WrappedResponse<PhotoListBody>).data.items).toEqual([]);
      const args = prisma.photo.findMany.mock.calls.at(-1)?.[0];
      expect(JSON.stringify(args?.where)).toContain(JSON.stringify({ id: { in: [] } }));
    });

    it("returns 500 INTERNAL_ERROR and writes nothing when the S3 HEAD of one photo fails", async () => {
      const second = buildPhoto({
        id: TEST_OTHER_PHOTO_ID,
        s3Key: buildPhotoS3Key(TEST_EVENT_ID, TEST_OTHER_PHOTO_ID),
        status: "PENDING",
      });
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildParticipantAccess()]) as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto({ status: "PENDING" }), second]);
      s3Service.headObject.mockImplementation((key: string) =>
        key === second.s3Key
          ? Promise.reject(new Error("S3 HEAD failed"))
          : Promise.resolve({ exists: true, contentType: "image/jpeg", sizeBytes: 1024 }),
      );

      const response = await request(httpServer)
        .post(confirmPath())
        .set(authHeader())
        .send({ photoIds: [TEST_PHOTO_ID, TEST_OTHER_PHOTO_ID] })
        .expect(500);

      expectApiError(response.body as ErrorResponse, INTERNAL_ERROR_CODE);
      expect(s3Service.headObject).toHaveBeenCalledTimes(2);
      expect(prisma.photo.updateMany).not.toHaveBeenCalled();
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      expect(s3Service.sha256OfObject).not.toHaveBeenCalled();
    });
  });

  describe("GET /events/:eventId/photos", () => {
    it("returns 200 with mapped photos and a null cursor on the last page", async () => {
      const photo = buildPhoto();
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
      prisma.photo.findMany.mockResolvedValue([photo]);

      const response = await request(httpServer).get(photosListPath()).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<PhotoListBody>;
      expect(body.data.items).toHaveLength(1);
      expect(body.data.items[0]).toMatchObject(expectedPhotoResponse(photo, TEST_SIGNED_GET_URL));
      expect(body.data.nextCursor).toBeNull();
      expect(body.meta.path).toBe(photosListPath());
    });

    it("returns 200 with a nextCursor when more photos exist", async () => {
      const first = buildPhoto();
      const second = buildPhoto({ id: TEST_OTHER_PHOTO_ID });
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
      prisma.photo.findMany.mockResolvedValue([first, second]);

      const response = await request(httpServer)
        .get(photosListPath())
        .query({ limit: 1 })
        .set(authHeader())
        .expect(200);

      const body = response.body as WrappedResponse<PhotoListBody>;
      expect(body.data.items).toHaveLength(1);
      expect(body.data.nextCursor).toBe(encodeKeysetCursor(first));
    });

    it("returns 200 and applies a cursor as a keyset filter on the next page", async () => {
      const last = buildPhoto();
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
      prisma.photo.findMany.mockResolvedValue([buildPhoto({ id: TEST_OTHER_PHOTO_ID })]);

      const response = await request(httpServer)
        .get(photosListPath())
        .query({ cursor: encodeKeysetCursor(last), limit: 1 })
        .set(authHeader())
        .expect(200);

      const body = response.body as WrappedResponse<PhotoListBody>;
      expect(body.data.items.map((item) => item.id)).toEqual([TEST_OTHER_PHOTO_ID]);
      expect(body.data.nextCursor).toBeNull();
      expect(prisma.photo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { eventId: TEST_EVENT_ID, status: "READY" },
              expect.anything(),
              // The moderation visibility filter; its content is asserted below.
              expect.anything(),
              { OR: [{ createdAt: { lt: last.createdAt } }, { createdAt: last.createdAt, id: { lt: last.id } }] },
            ],
          },
          take: 2,
        }),
      );
    });

    it("returns 400 for a malformed cursor", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);

      const response = await request(httpServer)
        .get(photosListPath())
        .query({ cursor: TEST_PHOTO_ID })
        .set(authHeader())
        .expect(400);

      const body = response.body as ErrorResponse;
      expectApiError(body, BAD_REQUEST_CODE);
      expect(prisma.photo.findMany).not.toHaveBeenCalled();
    });

    it("returns 400 for an invalid limit", async () => {
      await request(httpServer).get(photosListPath()).query({ limit: 0 }).set(authHeader()).expect(400);
    });

    it("returns 400 for limit 101 or a non-numeric limit", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);

      for (const limit of ["101", "ten"]) {
        const response = await request(httpServer).get(photosListPath()).query({ limit }).set(authHeader()).expect(400);

        expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
      }
      expect(prisma.photo.findMany).not.toHaveBeenCalled();
    });

    it("returns 200 with up to 100 photos for limit 100, fetching 101", async () => {
      // Newest first, one minute apart, as the keyset order returns them.
      const photos = Array.from({ length: 101 }, (_, index) =>
        buildPhoto({
          id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          createdAt: new Date(TEST_NOW.getTime() - index * 60_000),
        }),
      );
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
      prisma.photo.findMany.mockResolvedValue(photos);

      const response = await request(httpServer)
        .get(photosListPath())
        .query({ limit: 100 })
        .set(authHeader())
        .expect(200);

      const body = response.body as WrappedResponse<PhotoListBody>;
      expect(body.data.items.map((item) => item.id)).toEqual(photos.slice(0, 100).map((photo) => photo.id));
      expect(body.data.nextCursor).toBe(encodeKeysetCursor(photos[99]));
      expect(prisma.photo.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 101 }));
    });

    it("returns 400 for an unknown query parameter such as status", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);

      const response = await request(httpServer)
        .get(photosListPath())
        .query({ status: "PENDING" })
        .set(authHeader())
        .expect(400);

      expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
      expect(prisma.photo.findMany).not.toHaveBeenCalled();
    });

    it("returns 200 with an empty page when createdAfter is later than createdBefore", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
      prisma.photo.findMany.mockResolvedValue([]);
      const createdAfter = "2026-11-02T00:00:00.000Z";
      const createdBefore = "2026-11-01T00:00:00.000Z";

      const response = await request(httpServer)
        .get(photosListPath())
        .query({ createdAfter, createdBefore })
        .set(authHeader())
        .expect(200);

      expect((response.body as WrappedResponse<PhotoListBody>).data).toEqual({ items: [], nextCursor: null });
      // The inverted range goes to the database as it came, and matches no row there.
      const [args] = prisma.photo.findMany.mock.calls[0];
      expect(args?.where?.AND).toContainEqual({
        eventId: TEST_EVENT_ID,
        status: "READY",
        createdAt: { gte: new Date(createdAfter), lte: new Date(createdBefore) },
      });
    });

    it("returns 200 with no photos in a suspended event, even for an organizer", async () => {
      prisma.event.findUnique.mockResolvedValue({
        ...eventWithAccess([buildOrganizerAccess()]),
        suspendedAt: new Date("2026-11-01T00:00:00.000Z"),
      } as never);
      prisma.photo.findMany.mockResolvedValue([]);

      const response = await request(httpServer).get(photosListPath()).set(authHeader()).expect(200);

      expect((response.body as WrappedResponse<PhotoListBody>).data).toEqual({ items: [], nextCursor: null });
      const [args] = prisma.photo.findMany.mock.calls[0];
      // The visibility filter matches no photo at all, in place of the organizer's usual view.
      expect(args?.where?.AND).toContainEqual({ id: { in: [] } });
      expect(JSON.stringify(args?.where)).not.toContain('"reports"');
    });

    describe("filtered list query params", () => {
      it("returns 200 with a former member's kept photos when addedById is set", async () => {
        // The uploader is not among the event's members any more; their photos stayed.
        const first = buildPhoto({ addedById: TEST_TARGET_USER_ID });
        const second = buildPhoto({ id: TEST_OTHER_PHOTO_ID, addedById: TEST_TARGET_USER_ID });
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
        prisma.photo.findMany.mockResolvedValue([first, second]);

        const response = await request(httpServer)
          .get(photosListPath())
          .query({ addedById: TEST_TARGET_USER_ID, limit: 1 })
          .set(authHeader())
          .expect(200);

        const body = response.body as WrappedResponse<PhotoListBody>;
        expect(body.data.items.map((item) => item.id)).toEqual([TEST_PHOTO_ID]);
        expect(body.data.items[0].addedById).toBe(TEST_TARGET_USER_ID);
        expect(body.data.nextCursor).toBe(encodeKeysetCursor(first));
        expect(prisma.photo.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              AND: [
                { eventId: TEST_EVENT_ID, status: "READY", addedById: TEST_TARGET_USER_ID },
                expect.anything(),
                expect.anything(),
              ],
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 2,
          }),
        );
      });

      it("accepts several addedById values as an OR of uploaders", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
        prisma.photo.findMany.mockResolvedValue([]);

        await request(httpServer)
          .get(photosListPath())
          .query({ addedById: [TEST_TARGET_USER_ID, TEST_OTHER_USER_ID] })
          .set(authHeader())
          .expect(200);

        expect(prisma.photo.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              AND: [
                {
                  eventId: TEST_EVENT_ID,
                  status: "READY",
                  addedById: { in: [TEST_TARGET_USER_ID, TEST_OTHER_USER_ID] },
                },
                expect.anything(),
                expect.anything(),
              ],
            },
          }),
        );
      });

      it("applies the cursor on the next page of one person's frames", async () => {
        const last = buildPhoto({ addedById: TEST_TARGET_USER_ID });
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
        prisma.photo.findMany.mockResolvedValue([]);

        await request(httpServer)
          .get(photosListPath())
          .query({ addedById: TEST_TARGET_USER_ID, cursor: encodeKeysetCursor(last) })
          .set(authHeader())
          .expect(200);

        const [args] = prisma.photo.findMany.mock.calls[0];
        expect(args?.where?.AND).toContainEqual({
          OR: [{ createdAt: { lt: last.createdAt } }, { createdAt: last.createdAt, id: { lt: last.id } }],
        });
      });

      it("returns 200 with an empty page, not a 404, for an uploader the caller has blocked", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
        prisma.userBlock.findMany.mockResolvedValue([
          { blockerId: TEST_USER_ID, blockedId: TEST_TARGET_USER_ID },
        ] as never);
        prisma.photo.findMany.mockResolvedValue([]);

        const response = await request(httpServer)
          .get(photosListPath())
          .query({ addedById: TEST_TARGET_USER_ID })
          .set(authHeader())
          .expect(200);

        expect((response.body as WrappedResponse<PhotoListBody>).data).toEqual({ items: [], nextCursor: null });
        const [args] = prisma.photo.findMany.mock.calls[0];
        const filters = JSON.stringify(args?.where);
        expect(filters).toContain(JSON.stringify({ addedById: TEST_TARGET_USER_ID }).slice(1, -1));
        expect(filters).toContain(JSON.stringify({ addedById: { notIn: [TEST_TARGET_USER_ID] } }));
      });

      it("returns 200 with an empty page for an id that added nothing", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
        prisma.photo.findMany.mockResolvedValue([]);

        const response = await request(httpServer)
          .get(photosListPath())
          .query({ addedById: TEST_OTHER_USER_ID })
          .set(authHeader())
          .expect(200);

        expect((response.body as WrappedResponse<PhotoListBody>).data).toEqual({ items: [], nextCursor: null });
      });

      it("returns 400 when addedById is not a UUID", async () => {
        const response = await request(httpServer)
          .get(photosListPath())
          .query({ addedById: "someone" })
          .set(authHeader())
          .expect(400);

        expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
        expect(prisma.photo.findMany).not.toHaveBeenCalled();
      });

      it("narrows by inclusive createdAfter and createdBefore upload times", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
        prisma.photo.findMany.mockResolvedValue([]);
        const createdAfter = "2026-11-01T00:00:00.000Z";
        const createdBefore = "2026-11-02T23:59:59.999Z";

        await request(httpServer)
          .get(photosListPath())
          .query({ createdAfter, createdBefore })
          .set(authHeader())
          .expect(200);

        expect(prisma.photo.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              AND: [
                {
                  eventId: TEST_EVENT_ID,
                  status: "READY",
                  createdAt: { gte: new Date(createdAfter), lte: new Date(createdBefore) },
                },
                expect.anything(),
                expect.anything(),
              ],
            },
          }),
        );
      });

      it("returns 400 when createdAfter is not an ISO datetime", async () => {
        const response = await request(httpServer)
          .get(photosListPath())
          .query({ createdAfter: "last-weekend" })
          .set(authHeader())
          .expect(400);

        expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
        expect(prisma.photo.findMany).not.toHaveBeenCalled();
      });

      it("combines uploader and upload-time filters", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
        prisma.photo.findMany.mockResolvedValue([]);
        const createdAfter = "2026-11-01T00:00:00.000Z";

        await request(httpServer)
          .get(photosListPath())
          .query({
            addedById: TEST_TARGET_USER_ID,
            createdAfter,
          })
          .set(authHeader())
          .expect(200);

        expect(prisma.photo.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              AND: [
                {
                  eventId: TEST_EVENT_ID,
                  status: "READY",
                  addedById: TEST_TARGET_USER_ID,
                  createdAt: { gte: new Date(createdAfter) },
                },
                expect.anything(),
                expect.anything(),
              ],
            },
          }),
        );
      });

      it("returns 400 for a repeated addedById value", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);

        const response = await request(httpServer)
          .get(photosListPath())
          .query({ addedById: [TEST_TARGET_USER_ID, TEST_TARGET_USER_ID] })
          .set(authHeader())
          .expect(400);

        expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
        expect(prisma.photo.findMany).not.toHaveBeenCalled();
      });

      it("returns 400 for more than 100 addedById values", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
        const uploaders = Array.from(
          { length: 101 },
          (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        );

        const response = await request(httpServer)
          .get(photosListPath())
          .query({ addedById: uploaders })
          .set(authHeader())
          .expect(400);

        expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
        expect(prisma.photo.findMany).not.toHaveBeenCalled();
      });

      it("treats an empty addedById as no uploader filter", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
        prisma.photo.findMany.mockResolvedValue([]);

        await request(httpServer).get(photosListPath()).query({ addedById: "" }).set(authHeader()).expect(200);

        const [args] = prisma.photo.findMany.mock.calls[0];
        // Exactly this: no uploader in the list's own filter.
        expect(args?.where?.AND).toContainEqual({ eventId: TEST_EVENT_ID, status: "READY" });
      });

      it("returns 400 for an ISO week date in createdAfter such as 2026-W10", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
        prisma.photo.findMany.mockResolvedValue([]);

        const response = await request(httpServer)
          .get(photosListPath())
          .query({ createdAfter: "2026-W10" })
          .set(authHeader())
          .expect(400);

        expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
        expect(prisma.photo.findMany).not.toHaveBeenCalled();
      });

      it("returns 400 for an impossible calendar day in createdBefore such as 2026-02-30", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
        prisma.photo.findMany.mockResolvedValue([]);

        const response = await request(httpServer)
          .get(photosListPath())
          .query({ createdBefore: "2026-02-30" })
          .set(authHeader())
          .expect(400);

        expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
        expect(prisma.photo.findMany).not.toHaveBeenCalled();
      });

      it("returns 400 for a date without a time in createdAfter such as 2026-03-01", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
        prisma.photo.findMany.mockResolvedValue([]);

        const response = await request(httpServer)
          .get(photosListPath())
          .query({ createdAfter: "2026-03-01" })
          .set(authHeader())
          .expect(400);

        expectApiError(response.body as ErrorResponse, BAD_REQUEST_CODE);
        expect(prisma.photo.findMany).not.toHaveBeenCalled();
      });

      it("accepts a date-time with a UTC offset in createdBefore", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
        prisma.photo.findMany.mockResolvedValue([]);

        await request(httpServer)
          .get(photosListPath())
          .query({ createdBefore: "2026-11-02T23:59:59+02:00" })
          .set(authHeader())
          .expect(200);

        const args = prisma.photo.findMany.mock.calls[0]?.[0];
        expect(JSON.stringify(args?.where)).toContain(new Date("2026-11-02T21:59:59.000Z").toISOString());
      });
    });

    it("returns 200 without the photos that reports or blocks hide from a member", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildViewerAccess()]) as never);
      prisma.report.groupBy.mockResolvedValue([
        { eventId: TEST_EVENT_ID, photoId: TEST_OTHER_PHOTO_ID, _count: { _all: 3 } },
      ] as never);
      prisma.userBlock.findMany.mockResolvedValue([
        { blockerId: TEST_USER_ID, blockedId: TEST_TARGET_USER_ID },
        { blockerId: TEST_OTHER_USER_ID, blockedId: TEST_USER_ID },
      ] as never);
      prisma.photo.findMany.mockResolvedValue([]);

      await request(httpServer).get(photosListPath()).set(authHeader()).expect(200);

      const [args] = prisma.photo.findMany.mock.calls[0];
      const filters = JSON.stringify(args?.where);
      expect(filters).toContain(JSON.stringify({ reports: { none: { reporterId: TEST_USER_ID, status: "OPEN" } } }));
      expect(filters).toContain(JSON.stringify({ id: { notIn: [TEST_OTHER_PHOTO_ID] } }));
      expect(filters).toContain(JSON.stringify({ addedById: { notIn: [TEST_TARGET_USER_ID, TEST_OTHER_USER_ID] } }));
    });

    it("returns 200 with nothing hidden for an organizer of the event", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([buildOrganizerAccess()]) as never);
      prisma.photo.findMany.mockResolvedValue([]);

      await request(httpServer).get(photosListPath()).set(authHeader()).expect(200);

      const [args] = prisma.photo.findMany.mock.calls[0];
      expect(JSON.stringify(args?.where)).not.toContain("notIn");
      expect(prisma.report.groupBy).not.toHaveBeenCalled();
      expect(prisma.userBlock.findMany).not.toHaveBeenCalled();
    });

    it("returns 200 with no photos once the gallery has closed, even for an organizer", async () => {
      prisma.event.findUnique.mockResolvedValue({
        ...eventWithAccess([buildOrganizerAccess()]),
        galleryClosesAt: new Date(Date.now() - 60 * 1000),
      } as never);
      prisma.photo.findMany.mockResolvedValue([]);

      const response = await request(httpServer).get(photosListPath()).set(authHeader()).expect(200);

      expect((response.body as WrappedResponse<{ items: unknown[] }>).data.items).toEqual([]);
      const [args] = prisma.photo.findMany.mock.calls[0];
      expect(JSON.stringify(args?.where)).toContain(JSON.stringify({ id: { in: [] } }));
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).get(photosListPath()).expect(401);
    });

    it("returns 403 to the event's creator once they are no longer a member", async () => {
      prisma.event.findUnique.mockResolvedValue({ ...eventWithAccess([]), creatorId: TEST_USER_ID } as never);

      const response = await request(httpServer).get(photosListPath()).set(authHeader()).expect(403);

      expectApiError(response.body as ErrorResponse, FORBIDDEN_CODE);
      expect(prisma.photo.findMany).not.toHaveBeenCalled();
    });

    it("returns 403 when the caller is not a member of the event", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithAccess([]) as never);

      const response = await request(httpServer)
        .get(photosListPath())
        .set(authHeader(TEST_OTHER_ACCESS_TOKEN))
        .expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, FORBIDDEN_CODE);
    });

    it("returns 404 when the event does not exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      await request(httpServer).get(photosListPath()).set(authHeader()).expect(404);
    });
  });

  describe("GET /photos/:photoId", () => {
    it("returns 200 with the photo and a presigned download URL for a member", async () => {
      const photo = buildPhoto();
      prisma.photo.findUnique.mockResolvedValue(photoWithAccess([buildViewerAccess()]) as never);

      const response = await request(httpServer).get(photoPath()).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<PhotoBody>;
      expect(body.data).toMatchObject(expectedPhotoResponse(photo, TEST_SIGNED_GET_URL));
    });

    it("links the copies of an iPhone's HEIC too", async () => {
      prisma.photo.findUnique.mockResolvedValue({
        ...photoWithAccess([buildViewerAccess()]),
        contentType: "image/heic",
      } as never);

      const response = await request(httpServer).get(photoPath()).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<PhotoBody>;
      expect(body.data).toMatchObject({
        url: TEST_SIGNED_GET_URL,
        thumbnailUrl: TEST_SIGNED_THUMBNAIL_URL,
        displayUrl: TEST_SIGNED_DISPLAY_URL,
      });
    });

    it("returns 404 when reports or blocks hide the photo from the caller", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoWithAccess([buildViewerAccess()]) as never);
      prisma.photo.count.mockResolvedValue(0);

      const response = await request(httpServer).get(photoPath()).set(authHeader()).expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
      expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
    });

    it("returns 404 once the photo's gallery has closed, even for an organizer", async () => {
      prisma.photo.findUnique.mockResolvedValue({
        ...buildPhoto(),
        event: { ...eventWithAccess([buildOrganizerAccess()]), galleryClosedAt: new Date() },
      } as never);
      prisma.photo.count.mockResolvedValue(0);

      await request(httpServer).get(photoPath()).set(authHeader()).expect(404);

      expect(prisma.photo.count).toHaveBeenCalledWith({ where: { AND: [{ id: TEST_PHOTO_ID }, { id: { in: [] } }] } });
      expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
    });

    it("returns 404 for a photo in a suspended event, even for an organizer", async () => {
      prisma.photo.findUnique.mockResolvedValue({
        ...buildPhoto({ addedById: TEST_OTHER_USER_ID }),
        event: { ...eventWithAccess([buildOrganizerAccess()]), suspendedAt: new Date("2026-11-01T00:00:00.000Z") },
      } as never);
      // The photo row exists; only a filter that matches no photo at all keeps it out.
      prisma.photo.count.mockImplementation((({ where }: { where: { AND: unknown[] } }) =>
        Promise.resolve(where.AND.some((clause) => JSON.stringify(clause) === '{"id":{"in":[]}}') ? 0 : 1)) as never);

      const response = await request(httpServer).get(photoPath()).set(authHeader()).expect(404);

      expectApiError(response.body as ErrorResponse, NOT_FOUND_CODE);
      expect(prisma.photo.count).toHaveBeenCalledWith({ where: { AND: [{ id: TEST_PHOTO_ID }, { id: { in: [] } }] } });
      expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
    });

    it("returns 404 when the photo does not exist", async () => {
      prisma.photo.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).get(photoPath()).set(authHeader()).expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
    });

    it("returns 404 when the photo is still PENDING", async () => {
      prisma.photo.findUnique.mockResolvedValue(
        photoWithAccess([buildViewerAccess()], {
          status: "PENDING",
        }) as never,
      );

      await request(httpServer).get(photoPath()).set(authHeader()).expect(404);
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).get(photoPath()).expect(401);
    });

    it("returns 403 to the event's creator once they are no longer a member", async () => {
      prisma.photo.findUnique.mockResolvedValue({
        ...buildPhoto({ addedById: TEST_OTHER_USER_ID }),
        event: { ...eventWithAccess([]), creatorId: TEST_USER_ID },
      } as never);

      const response = await request(httpServer).get(photoPath()).set(authHeader()).expect(403);

      expectApiError(response.body as ErrorResponse, FORBIDDEN_CODE);
      expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
    });

    it("returns 403 when the caller is not a member of the event", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoWithAccess([]) as never);

      await request(httpServer).get(photoPath()).set(authHeader(TEST_OTHER_ACCESS_TOKEN)).expect(403);
    });
  });

  describe("DELETE /photos/:photoId", () => {
    beforeEach(() => {
      prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
      prisma.report.updateMany.mockResolvedValue({ count: 0 });
      prisma.report.findMany.mockResolvedValue([]);
      // The event, read again under its lock before someone else's photo goes.
      prisma.$queryRaw.mockResolvedValue([{ suspendedAt: null, underReviewAt: null }]);
    });

    it("returns 204 when an organizer deletes another member's photo", async () => {
      const photo = photoWithAccess([buildOrganizerAccess()], { addedById: TEST_OTHER_USER_ID });
      prisma.photo.findUnique.mockResolvedValue(photo as never);
      prisma.photo.delete.mockResolvedValue(buildPhoto() as never);
      prisma.report.findMany.mockResolvedValue([
        {
          id: TEST_REPORT_ID,
          photoId: photo.id,
          queue: "ORGANIZERS",
          reason: "SPAM",
          reporterId: TEST_TARGET_USER_ID,
          reportedUserId: TEST_OTHER_USER_ID,
        },
      ] as never);

      await request(httpServer).delete(photoPath()).set(authHeader()).expect(204);

      // Its OPEN reports close with it: an organizer who may judge them all removed it.
      expect(prisma.report.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: { in: [TEST_REPORT_ID] }, status: "OPEN" },
          data: expect.objectContaining({ status: "ACTIONED", closedReason: "PHOTO_REMOVED" }) as unknown,
        }),
      );

      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(photo.s3Key));
      expect(prisma.photo.delete).toHaveBeenCalledWith({ where: { id: TEST_PHOTO_ID } });
    });

    it("returns 204 when the uploader cancels their own pending slot after losing event access", async () => {
      const photo = photoWithAccess([], { status: "PENDING" });
      prisma.photo.findUnique.mockResolvedValue(photo as never);
      prisma.photo.delete.mockResolvedValue(buildPhoto({ status: "PENDING" }) as never);

      await request(httpServer).delete(photoPath()).set(authHeader()).expect(204);

      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(photo.s3Key));
      expect(prisma.photo.delete).toHaveBeenCalledWith({ where: { id: TEST_PHOTO_ID } });
    });

    it("returns 204 when a former member deletes their own READY photo", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoWithAccess([]) as never);
      prisma.photo.delete.mockResolvedValue(buildPhoto() as never);

      await request(httpServer).delete(photoPath()).set(authHeader()).expect(204);

      expect(s3Service.deleteObjects).toHaveBeenCalledTimes(1);
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(buildPhoto().s3Key));
      expect(prisma.photo.delete).toHaveBeenCalledWith({ where: { id: TEST_PHOTO_ID } });
    });

    it("returns 403 when a former member deletes someone else's photo", async () => {
      prisma.photo.findUnique.mockResolvedValue(photoWithAccess([], { addedById: TEST_OTHER_USER_ID }) as never);

      await request(httpServer).delete(photoPath()).set(authHeader()).expect(403);

      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it("returns 403 when a participant deletes someone else's photo", async () => {
      prisma.photo.findUnique.mockResolvedValue(
        photoWithAccess([buildParticipantAccess()], {
          addedById: TEST_OTHER_USER_ID,
        }) as never,
      );

      const response = await request(httpServer).delete(photoPath()).set(authHeader()).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "ORGANIZER_ONLY", { action: "delete", subject: "Photo" });
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it.each([
      ["participant", buildParticipantAccess()],
      ["organizer", buildOrganizerAccess()],
    ])("returns the same 404 as an unknown photo to a %s the photo is hidden from", async (_role, access) => {
      prisma.photo.findUnique.mockResolvedValueOnce(null);
      const unknown = await request(httpServer).delete(photoPath()).set(authHeader()).expect(404);

      prisma.photo.findUnique.mockResolvedValue(photoWithAccess([access], { addedById: TEST_OTHER_USER_ID }) as never);
      prisma.photo.count.mockResolvedValue(0);
      const hidden = await request(httpServer).delete(photoPath()).set(authHeader()).expect(404);

      expectApiError(hidden.body as ErrorResponse, NOT_FOUND_CODE);
      expect((hidden.body as ErrorResponse).message).toBe((unknown.body as ErrorResponse).message);
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(prisma.photo.delete).not.toHaveBeenCalled();
    });

    describe("in a suspended or under-review event", () => {
      const inEvent = (
        access: ReturnType<typeof buildOrganizerAccess>[],
        state: { suspendedAt?: Date; underReviewAt?: Date },
        overrides: Parameters<typeof buildPhoto>[0] = {},
      ) => ({
        ...buildPhoto(overrides),
        event: { ...eventWithAccess(access), ...buildEvent(state), eventAccesses: access },
      });

      it.each([
        ["suspended", { suspendedAt: new Date("2026-11-01T00:00:00Z") }, "EVENT_SUSPENDED"],
        ["under review", { underReviewAt: new Date("2026-11-01T00:00:00Z") }, "EVENT_UNDER_REVIEW"],
      ] as const)(
        "returns 403 when an organizer deletes another member's photo in a %s event",
        async (_state, state, code) => {
          prisma.photo.findUnique.mockResolvedValue(
            inEvent([buildOrganizerAccess()], state, { addedById: TEST_OTHER_USER_ID }) as never,
          );

          const response = await request(httpServer).delete(photoPath()).set(authHeader()).expect(403);

          expectApiError(response.body as ErrorResponse, code);
          expect(s3Service.deleteObjects).not.toHaveBeenCalled();
          expect(prisma.photo.delete).not.toHaveBeenCalled();
          expect(prisma.report.updateMany).not.toHaveBeenCalled();
        },
      );

      it.each([
        ["suspended", { suspendedAt: new Date("2026-11-01T00:00:00Z") }],
        ["under review", { underReviewAt: new Date("2026-11-01T00:00:00Z") }],
      ])("returns 204 when the uploader deletes their own photo in a %s event", async (_state, state) => {
        evidence.preserveBeforeDelete.mockClear();
        const photo = inEvent([buildParticipantAccess()], state);
        prisma.photo.findUnique.mockResolvedValue(photo as never);
        prisma.photo.delete.mockResolvedValue(buildPhoto() as never);

        await request(httpServer).delete(photoPath()).set(authHeader()).expect(204);

        // The uploader's delete still makes the evidence copy first (docs/moderation.md §7).
        expect(evidence.preserveBeforeDelete).toHaveBeenCalledWith([photo.s3Key]);
        expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(photo.s3Key));
        expect(prisma.photo.delete).toHaveBeenCalledWith({ where: { id: TEST_PHOTO_ID } });
      });
    });

    it("returns 404 when the photo does not exist", async () => {
      prisma.photo.findUnique.mockResolvedValue(null);

      await request(httpServer).delete(photoPath()).set(authHeader()).expect(404);
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).delete(photoPath()).expect(401);
    });

    it("returns 204 when an organizer deletes a photo whose uploader deleted their account", async () => {
      const photo = photoWithAccess([buildOrganizerAccess()], { addedById: null });
      prisma.photo.findUnique.mockResolvedValue(photo as never);
      prisma.photo.delete.mockResolvedValue(buildPhoto({ addedById: null }) as never);
      prisma.report.findMany.mockResolvedValue([
        {
          id: TEST_REPORT_ID,
          photoId: photo.id,
          queue: "ORGANIZERS",
          reason: "SPAM",
          reporterId: TEST_TARGET_USER_ID,
          reportedUserId: null,
        },
      ] as never);

      await request(httpServer).delete(photoPath()).set(authHeader()).expect(204);

      // Nobody is the uploader any more, so the organizer's delete is a verdict on the reports.
      expect(prisma.report.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: { in: [TEST_REPORT_ID] }, status: "OPEN" },
          data: expect.objectContaining({
            status: "ACTIONED",
            closedReason: "PHOTO_REMOVED",
            closedByRole: "ORGANIZER",
          }) as unknown,
        }),
      );
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(photo.s3Key));
      expect(prisma.photo.delete).toHaveBeenCalledWith({ where: { id: TEST_PHOTO_ID } });
    });

    it("returns 204 when a viewer deletes a photo they added as a participant before being demoted", async () => {
      const photo = photoWithAccess([buildViewerAccess()]);
      prisma.photo.findUnique.mockResolvedValue(photo as never);
      prisma.photo.delete.mockResolvedValue(buildPhoto() as never);
      prisma.report.findMany.mockResolvedValue([
        {
          id: TEST_REPORT_ID,
          photoId: photo.id,
          queue: "ORGANIZERS",
          reason: "SPAM",
          reporterId: TEST_TARGET_USER_ID,
          reportedUserId: TEST_USER_ID,
        },
      ] as never);

      await request(httpServer).delete(photoPath()).set(authHeader()).expect(204);

      // The uploader takes their own photo back: not a verdict, so the report closes as TARGET_GONE.
      expect(prisma.report.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: "TARGET_GONE", closedByRole: "SUBJECT" }) as unknown,
        }),
      );
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(photo.s3Key));
      expect(prisma.photo.delete).toHaveBeenCalledWith({ where: { id: TEST_PHOTO_ID } });
    });

    it("returns 404 NOT_FOUND for the second of two concurrent deletes of one photo", async () => {
      prisma.photo.findUnique.mockResolvedValue(
        photoWithAccess([buildOrganizerAccess()], { addedById: TEST_OTHER_USER_ID }) as never,
      );
      // Both requests read the row before either deletes it; the database lets only one delete go through.
      let rowExists = true;
      let arrived = 0;
      let bothArrived!: () => void;
      const lookupsDone = new Promise<void>((resolve) => (bothArrived = resolve));
      prisma.$transaction.mockImplementation(async (fn) => {
        arrived += 1;
        if (arrived === 2) bothArrived();
        await lookupsDone;
        return (fn as (tx: unknown) => Promise<unknown>)(prisma);
      });
      prisma.photo.delete.mockImplementation((() => {
        if (!rowExists) {
          return Promise.reject(
            new Prisma.PrismaClientKnownRequestError("Record to delete does not exist", {
              code: "P2025",
              clientVersion: "7.8.0",
            }),
          );
        }
        rowExists = false;
        return Promise.resolve(buildPhoto());
      }) as never);

      const responses = await Promise.all([1, 2].map(() => request(httpServer).delete(photoPath()).set(authHeader())));

      expect(responses.map((response) => response.status).sort()).toEqual([204, 404]);
      const loser = responses.find((response) => response.status !== 204);
      expectApiError(loser?.body as ErrorResponse, NOT_FOUND_CODE);
    });
  });

  describe("the photo hash backfill job", () => {
    beforeEach(() => {
      // No cover or profile picture is waiting for a hash, nor has this one.
      prisma.$queryRaw.mockResolvedValue([]);
      prisma.event.findMany.mockResolvedValue([]);
      prisma.userDetails.findMany.mockResolvedValue([]);
    });

    it("hashes READY photos confirmed without a hash, in a bounded batch", async () => {
      const photo = buildPhoto();
      prisma.photo.findMany.mockResolvedValue([{ id: photo.id, s3Key: photo.s3Key }] as never);
      prisma.photo.updateMany.mockResolvedValue({ count: 1 });

      const result = await app.get(PhotoHashBackfillService).runBackfill();

      expect(result).toEqual({ hashed: 1, failed: 0, removedImageMatches: 0 });
      expect(prisma.photo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { status: "READY", sha256: null }, take: 100 }),
      );
      expect(s3Service.sha256OfObject).toHaveBeenCalledWith(photo.s3Key, expect.anything());
      expect(prisma.photo.updateMany).toHaveBeenCalledWith({
        where: { id: photo.id, sha256: null },
        data: { sha256 },
      });
      // Nothing it hashed is a removed image, so nothing is removed.
      expect(prisma.report.create).not.toHaveBeenCalled();
    });

    it("removes a photo that turns out to be a removed child-safety image, under a held child-safety report", async () => {
      const photo = buildPhoto();
      const copy = {
        id: photo.id,
        eventId: photo.eventId,
        s3Key: photo.s3Key,
        contentType: photo.contentType,
        sizeBytes: photo.sizeBytes,
        addedById: photo.addedById,
        event: { title: "Test Event" },
      };
      prisma.photo.findMany
        .mockResolvedValueOnce([{ id: photo.id, s3Key: photo.s3Key }] as never)
        .mockResolvedValueOnce([copy] as never);
      prisma.photo.updateMany.mockResolvedValue({ count: 1 });
      prisma.reportEvidence.findMany.mockResolvedValue([{ sha256, reportId: TEST_REPORT_ID }] as never);
      prisma.report.findMany.mockResolvedValue([
        {
          id: TEST_REPORT_ID,
          reason: "CHILD_SAFETY",
          resolvedById: TEST_OTHER_USER_ID,
          holdUntil: null,
          holdReason: null,
          evidence: { id: "ev-1", sha256, objectS3Key: null },
        },
      ] as never);
      prisma.report.create.mockResolvedValue({ id: "linked-report" } as never);
      prisma.report.updateManyAndReturn.mockResolvedValue([]);
      // No cover and no profile picture to hash. Then the photo's row is locked before it is removed; it is still there.
      prisma.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValue([{ id: photo.id }]);
      // The step itself is the real one, on the app's stubs: finding, removing and discarding.
      evidence.removeKnownImages.mockImplementationOnce(
        (hashes: string[], at?: Date) =>
          EvidenceService.prototype.removeKnownImages.call(
            { identicalCopiesService: app.get(IdenticalCopiesService), discardImages: evidence.discardImages },
            hashes,
            at,
          ) as Promise<number>,
      );
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
      const now = new Date();

      const result = await app.get(PhotoHashBackfillService).runBackfill(now);

      expect(result).toEqual({ hashed: 1, failed: 0, removedImageMatches: 1 });
      expect(prisma.report.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [{ id: { in: [TEST_REPORT_ID] } }, REMOVED_IMAGE_REPORTS] },
        }),
      );
      expect(prisma.report.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          photoId: photo.id,
          reportedUserId: photo.addedById,
          reason: "CHILD_SAFETY",
          status: "ACTIONED",
          holdUntil: new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000),
          holdReason: "CHILD_SAFETY",
        }) as unknown,
        select: { id: true },
      });
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [photo.id] } } });
      // Copied to evidence before its object goes; the discard keeps a child-safety image's copy.
      expect(evidence.preserveBeforeDelete).toHaveBeenCalledWith([photo.s3Key]);
      expect(evidence.discardImages).toHaveBeenCalledWith(["linked-report"], now);
    });
  });
});
