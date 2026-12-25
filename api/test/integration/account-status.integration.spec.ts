import { INestApplication } from "@nestjs/common";
import { AccountDeletionPhotoPolicy, DevicePlatform, PrismaClient } from "generated/prisma/client";
import { Server } from "http";
import { DeepMockProxy, mockDeep, mockReset } from "jest-mock-extended";
import { AppleSiwaService } from "src/sdk/apple/apple-siwa.service";
import { Auth0ManagementService } from "src/sdk/auth0/auth0-management.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import { ClaimedDeletion } from "src/users/account-deletion-claim";
import request from "supertest";
import {
  TEST_DELETING_ACCESS_TOKEN,
  TEST_SUSPENDED_ACCESS_TOKEN,
  TEST_SUSPENDED_DELETING_ACCESS_TOKEN,
  authHeader,
} from "./helpers/auth.fixtures";
import { createTestApp } from "./helpers/create-test-app";
import { ErrorResponse, expectApiError } from "./helpers/expect-api-error";
import { TEST_EVENT_ID } from "./helpers/events.fixtures";
import { TEST_PHOTO_ID } from "./helpers/photos.fixtures";
import { TEST_NOW, TEST_PROVIDER_SUB, TEST_USER_ID, buildUserWithDetails } from "./helpers/users.fixtures";

const USERS_PATH = `/${API_GLOBAL_PREFIX}/users`;
const DEVICES_PATH = `${USERS_PATH}/me/devices`;
const DELETE_ME_PATH = `${USERS_PATH}/me?photos=${AccountDeletionPhotoPolicy.KEEP}`;
const TEST_DEVICE_ID = "77777777-7777-4777-8777-777777777777";
const TEST_PUSH_TOKEN = "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]";
const SUSPENDED_AT = new Date("2026-06-01T09:00:00.000Z");
const SOLO_EVENT_ID = "aaaaaaaa-0000-0000-0000-000000000001";
const EVENTS_PATH = `/${API_GLOBAL_PREFIX}/events`;
const PHOTOS_PATH = `/${API_GLOBAL_PREFIX}/photos`;

type WrappedResponse<T> = { data: T; meta: { timestamp: string; path: string } };
type Method = "get" | "post" | "patch" | "put" | "delete";
type Route = { method: Method; path: string };

/** Every users route the guard refuses a suspended account on (no @AllowSuspended()). */
const SUSPENDED_REFUSED: Route[] = [
  { method: "post", path: `${USERS_PATH}/me/onboarding` },
  { method: "get", path: `${USERS_PATH}/username-availability?username=jane.doe` },
  { method: "get", path: `${USERS_PATH}/me/limits` },
  { method: "patch", path: `${USERS_PATH}/me` },
  { method: "post", path: `${USERS_PATH}/me/avatar/upload-url` },
  { method: "put", path: `${USERS_PATH}/me/avatar` },
  { method: "delete", path: `${USERS_PATH}/me/avatar` },
  { method: "post", path: `${USERS_PATH}/me/password-change-ticket` },
];

/** Every photos route. None is marked @AllowSuspended() or @AllowDeletionInProgress(). */
const PHOTO_ROUTES: (Route & { body?: object })[] = [
  {
    method: "post",
    path: `${EVENTS_PATH}/${TEST_EVENT_ID}/photos/upload-urls`,
    body: { files: [{ contentType: "image/jpeg", sizeBytes: 2048 }] },
  },
  { method: "post", path: `${EVENTS_PATH}/${TEST_EVENT_ID}/photos/confirm`, body: { photoIds: [TEST_PHOTO_ID] } },
  { method: "get", path: `${EVENTS_PATH}/${TEST_EVENT_ID}/photos` },
  { method: "get", path: `${PHOTOS_PATH}/${TEST_PHOTO_ID}` },
  { method: "delete", path: `${PHOTOS_PATH}/${TEST_PHOTO_ID}` },
];

/** Every users and devices route but DELETE /users/me (the only one with @AllowDeletionInProgress()). */
const DELETING_REFUSED: Route[] = [
  ...SUSPENDED_REFUSED,
  { method: "get", path: `${USERS_PATH}/me` },
  { method: "get", path: `${USERS_PATH}/me/deletion-preview` },
  { method: "put", path: DEVICES_PATH },
  { method: "delete", path: `${DEVICES_PATH}/${TEST_DEVICE_ID}` },
];

// Suspended and deleting accounts over HTTP, through the production flag check
// that TestJwtAuthGuard delegates to. The guard answers before validation, so
// the refused requests carry no body.
describe("Account status through the guard (integration)", () => {
  let app: INestApplication;
  let prisma: DeepMockProxy<PrismaClient>;
  let auth0Management: DeepMockProxy<Auth0ManagementService>;
  let appleSiwa: DeepMockProxy<AppleSiwaService>;
  let httpServer: Server;

  const s3Service = {
    deleteObjects: jest.fn(),
    deleteObject: jest.fn(),
    headObject: jest.fn(),
    getPresignedUploadUrl: jest.fn(),
    getPresignedDownloadUrl: jest.fn(),
  };

  const send = ({ method, path }: Route, token: string) => request(httpServer)[method](path).set(authHeader(token));

  const claimedRow = (overrides: Partial<ClaimedDeletion> = {}): ClaimedDeletion => ({
    id: TEST_USER_ID,
    providerSub: TEST_PROVIDER_SUB,
    deletionStartedAt: TEST_NOW,
    auth0DeletedAt: null,
    deletionPhotoPolicy: AccountDeletionPhotoPolicy.KEEP,
    deletionAttempts: 0,
    deletionClaimedUntil: new Date(TEST_NOW.getTime() + 300_000),
    ...overrides,
  });

  /** The request's claim on the row succeeds with `claim`; every other raw statement answers no rows. */
  const answerRawStatements = (claim: ClaimedDeletion) => {
    prisma.$queryRaw.mockImplementation(((strings: TemplateStringsArray) =>
      Promise.resolve(strings.join("?").includes('COALESCE("deletionStartedAt"') ? [claim] : [])) as never);
  };

  /** The row the handler loads, then the saga's locked read of what the tombstone carries. */
  const stubAccount = (overrides: Parameters<typeof buildUserWithDetails>[0]) => {
    const user = buildUserWithDetails(overrides);
    prisma.user.findUnique
      .mockResolvedValueOnce(user)
      .mockResolvedValueOnce({ suspendedAt: user.suspendedAt, eventBans: [] } as never);
    prisma.user.delete.mockResolvedValue(user);
  };

  const expectDeleted = () => {
    expect(auth0Management.deleteUser).toHaveBeenCalledWith(TEST_PROVIDER_SUB);
    expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: TEST_USER_ID } });
  };

  beforeAll(async () => {
    auth0Management = mockDeep<Auth0ManagementService>();
    appleSiwa = mockDeep<AppleSiwaService>();
    const context = await createTestApp((builder) =>
      builder
        .overrideProvider(Auth0ManagementService)
        .useValue(auth0Management)
        .overrideProvider(AppleSiwaService)
        .useValue(appleSiwa)
        .overrideProvider(S3Service)
        .useValue(s3Service),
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
    mockReset(auth0Management);
    mockReset(appleSiwa);
    for (const method of Object.values(s3Service)) method.mockReset();
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
    answerRawStatements(claimedRow());
    // Deletion checks Auth0 (and Apple) can finish it, then preps an account with nothing to settle.
    auth0Management.checkAccess.mockResolvedValue({ ok: true });
    auth0Management.deleteUser.mockResolvedValue(undefined);
    appleSiwa.revocationProblem.mockReturnValue(null);
    prisma.eventAccess.findMany.mockResolvedValue([]);
    prisma.photo.findMany.mockResolvedValue([]);
    prisma.photo.updateMany.mockResolvedValue({ count: 0 });
    prisma.photo.deleteMany.mockResolvedValue({ count: 0 });
    prisma.report.updateMany.mockResolvedValue({ count: 0 });
    prisma.report.findMany.mockResolvedValue([]);
    prisma.event.findMany.mockResolvedValue([]);
    prisma.reportEvidence.updateMany.mockResolvedValue({ count: 0 });
    prisma.accountDeletionOutbox.createMany.mockResolvedValue({ count: 0 });
    prisma.accountDeletionOutbox.findMany.mockResolvedValue([]);
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
    prisma.usernameChange.findMany.mockResolvedValue([]);
    s3Service.deleteObjects.mockResolvedValue({ deleted: [], failed: [] });
  });

  describe("a suspended account", () => {
    it.each(SUSPENDED_REFUSED)(
      "refuses a suspended account with 403 ACCOUNT_SUSPENDED on every users route not marked @AllowSuspended: $method $path",
      async (route) => {
        const response = await send(route, TEST_SUSPENDED_ACCESS_TOKEN).expect(403);

        expectApiError(response.body as ErrorResponse, "ACCOUNT_SUSPENDED");
        expect(prisma.user.findUnique).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it("returns a suspended account its own profile with suspendedAt on GET /users/me", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails({ suspendedAt: SUSPENDED_AT }));

      const response = await send({ method: "get", path: `${USERS_PATH}/me` }, TEST_SUSPENDED_ACCESS_TOKEN).expect(200);

      expect((response.body as WrappedResponse<unknown>).data).toMatchObject({
        id: TEST_USER_ID,
        suspendedAt: SUSPENDED_AT.toISOString(),
      });
    });

    it("lets a suspended account preview its deletion", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails({ suspendedAt: SUSPENDED_AT }));
      prisma.eventAccess.findMany.mockResolvedValue([
        { eventId: SOLO_EVENT_ID, event: { title: "Picnic, just me" } },
      ] as never);
      prisma.eventAccess.count.mockResolvedValue(0);
      prisma.eventAccess.findFirst.mockResolvedValue(null);
      prisma.report.count.mockResolvedValue(0);
      prisma.event.deleteMany.mockResolvedValue({ count: 1 });
      prisma.$queryRaw.mockImplementation(((strings: TemplateStringsArray) =>
        Promise.resolve(strings.join("?").includes('FROM "Event"') ? [{ underReviewAt: null }] : [])) as never);

      const response = await send(
        { method: "get", path: `${USERS_PATH}/me/deletion-preview` },
        TEST_SUSPENDED_ACCESS_TOKEN,
      ).expect(200);

      expect((response.body as WrappedResponse<{ events: unknown[] }>).data.events).toEqual([
        { eventId: SOLO_EVENT_ID, title: "Picnic, just me", outcome: "DELETED" },
      ]);
      expect(auth0Management.deleteUser).not.toHaveBeenCalled();
    });

    it("lets a suspended account delete itself with 204", async () => {
      stubAccount({ suspendedAt: SUSPENDED_AT });

      await send({ method: "delete", path: DELETE_ME_PATH }, TEST_SUSPENDED_ACCESS_TOKEN).expect(204);

      expectDeleted();
    });

    it("lets a suspended account register and unregister a phone", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails({ suspendedAt: SUSPENDED_AT }));
      prisma.userDevice.findUnique.mockResolvedValue(null);
      prisma.userDevice.findMany.mockResolvedValue([]);
      prisma.userDevice.upsert.mockResolvedValue({
        id: TEST_DEVICE_ID,
        userId: TEST_USER_ID,
        token: TEST_PUSH_TOKEN,
        platform: DevicePlatform.IOS,
        locale: null,
        timezone: null,
        createdAt: TEST_NOW,
        lastSeenAt: TEST_NOW,
      });
      prisma.userDevice.deleteMany.mockResolvedValue({ count: 1 });

      // Account notices (the suspension itself) still reach the phone, and signing out still stops them.
      await send({ method: "put", path: DEVICES_PATH }, TEST_SUSPENDED_ACCESS_TOKEN)
        .send({ token: TEST_PUSH_TOKEN, platform: "IOS" })
        .expect(200);
      await send({ method: "delete", path: `${DEVICES_PATH}/${TEST_DEVICE_ID}` }, TEST_SUSPENDED_ACCESS_TOKEN).expect(
        204,
      );

      expect(prisma.userDevice.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ where: { token: TEST_PUSH_TOKEN } }),
      );
      expect(prisma.userDevice.deleteMany).toHaveBeenCalledWith({
        where: { id: TEST_DEVICE_ID, userId: TEST_USER_ID },
      });
    });
  });

  describe("an account being deleted", () => {
    it.each(DELETING_REFUSED)(
      "refuses an account being deleted with 401 ACCOUNT_DELETION_IN_PROGRESS on every users and devices route but DELETE /users/me: $method $path",
      async (route) => {
        const response = await send(route, TEST_DELETING_ACCESS_TOKEN).expect(401);

        expectApiError(response.body as ErrorResponse, "ACCOUNT_DELETION_IN_PROGRESS");
        expect(prisma.user.findUnique).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it("lets an account being deleted call DELETE /users/me again, and the deletion finishes with 204", async () => {
      const startedAt = new Date(TEST_NOW.getTime() - 60_000);
      stubAccount({ deletionStartedAt: startedAt, deletionPhotoPolicy: AccountDeletionPhotoPolicy.DELETE });
      // The claim keeps the first pass's start time and photo choice.
      answerRawStatements(
        claimedRow({ deletionStartedAt: startedAt, deletionPhotoPolicy: AccountDeletionPhotoPolicy.DELETE }),
      );

      await send({ method: "delete", path: DELETE_ME_PATH }, TEST_DELETING_ACCESS_TOKEN).expect(204);

      expectDeleted();
    });

    it("lets an account that is suspended and being deleted finish its deletion", async () => {
      stubAccount({ suspendedAt: SUSPENDED_AT, deletionStartedAt: TEST_NOW });

      await send({ method: "delete", path: DELETE_ME_PATH }, TEST_SUSPENDED_DELETING_ACCESS_TOKEN).expect(204);

      expectDeleted();
      // The tombstone still carries the suspension.
      expect(prisma.deletedProviderSub.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ create: expect.objectContaining({ suspendedAt: SUSPENDED_AT }) as unknown }),
      );
    });
  });

  // The photos routes answer these accounts from the guard too, before any
  // event, photo or storage read.
  describe("on the photos routes", () => {
    const sendPhoto = (route: (typeof PHOTO_ROUTES)[number], token: string) => {
      const pending = send(route, token);
      return route.body ? pending.send(route.body) : pending;
    };

    const expectNothingLoaded = () => {
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      expect(prisma.event.findUnique).not.toHaveBeenCalled();
      expect(prisma.photo.findUnique).not.toHaveBeenCalled();
      expect(prisma.photo.findMany).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      for (const method of Object.values(s3Service)) expect(method).not.toHaveBeenCalled();
    };

    it.each(PHOTO_ROUTES)("returns 403 ACCOUNT_SUSPENDED on $method $path for a suspended account", async (route) => {
      const response = await sendPhoto(route, TEST_SUSPENDED_ACCESS_TOKEN).expect(403);

      expectApiError(response.body as ErrorResponse, "ACCOUNT_SUSPENDED");
      expectNothingLoaded();
    });

    it.each(PHOTO_ROUTES)(
      "returns 401 ACCOUNT_DELETION_IN_PROGRESS on $method $path for an account being deleted",
      async (route) => {
        const response = await sendPhoto(route, TEST_DELETING_ACCESS_TOKEN).expect(401);

        expectApiError(response.body as ErrorResponse, "ACCOUNT_DELETION_IN_PROGRESS");
        expectNothingLoaded();
      },
    );
  });
});
