import { INestApplication, InternalServerErrorException, ServiceUnavailableException } from "@nestjs/common";
import { AccountDeletionPhotoPolicy, PhotoStatus, Prisma, PrismaClient } from "generated/prisma/client";
import { Server } from "http";
import { DeepMockProxy, mockDeep, mockReset } from "jest-mock-extended";
import { buildImageS3Key, MAX_IMAGE_SIZE_BYTES } from "src/images/images.constants";
import { AppleSiwaService, AppleTokenRevocationError } from "src/sdk/apple/apple-siwa.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { Auth0ManagementService } from "src/sdk/auth0/auth0-management.service";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import { hashProviderSub } from "src/users/deleted-provider-sub";
import { USER_AVATAR_S3_KEY_PREFIX } from "src/users/users.constants";
import { resolveApiErrorMessage } from "src/common/errors/api-error-codes";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { PrismaService } from "src/prisma/prisma.service";
import { ClaimedDeletion } from "src/users/account-deletion-claim";
import { AccountDeletionReconcilerService } from "src/users/account-deletion-reconciler.service";
import { UsersService } from "src/users/users.service";
import { UsersController } from "src/users/users.controller";
import { ALLOW_DELETION_IN_PROGRESS_KEY } from "src/auth/allow-suspended.decorator";
import { Reflector } from "@nestjs/core";
import { userWithDetailsInclude } from "src/users/users.types";
import request from "supertest";
import { expectApiError } from "./helpers/expect-api-error";
import { BAD_REQUEST_CODE, NOT_FOUND_CODE, UNAUTHORIZED_CODE } from "src/common/errors/http.errors";
import { TEST_EVENT_ID, buildEvent, buildViewerAccess } from "./helpers/events.fixtures";
import { TEST_PHOTO_ID, buildPhoto, withPhotoDerivatives } from "./helpers/photos.fixtures";
import { buildFreePlan } from "./helpers/plans.fixtures";
import {
  authHeader,
  TEST_APPLE_ACCESS_TOKEN,
  TEST_OTHER_ACCESS_TOKEN,
  TEST_OTHER_USER_ID,
} from "./helpers/auth.fixtures";
import { createTestApp } from "./helpers/create-test-app";
import {
  TEST_NOW,
  TEST_PROVIDER_SUB,
  TEST_USER_ID,
  buildUserWithDetails,
  buildUserWithoutDetails,
  createUserDetailsPayload,
  updateUserPayload,
} from "./helpers/users.fixtures";

const USERS_BASE_PATH = `/${API_GLOBAL_PREFIX}/users`;
const AVATAR_UPLOAD_URL = "https://s3.example/avatar-put?sig=1";
const AVATAR_URL = "https://s3.example/avatar-get?sig=1";
const AVATAR_UPLOAD_ID = "9f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f";
const IMAGE_SHA256 = "5e".repeat(32);
const AVATAR_S3_KEY = buildImageS3Key(USER_AVATAR_S3_KEY_PREFIX, TEST_USER_ID, AVATAR_UPLOAD_ID);

type WrappedResponse<T> = {
  data: T;
  meta: {
    timestamp: string;
    path: string;
  };
};

type ErrorResponse = {
  message?: string;
  code?: string;
  meta: {
    timestamp: string;
    path: string;
  };
};

describe("UsersController (integration)", () => {
  let app: INestApplication;
  let prisma: DeepMockProxy<PrismaClient>;
  let auth0Management: DeepMockProxy<Auth0ManagementService>;
  let appleSiwa: DeepMockProxy<AppleSiwaService>;
  let usersService: UsersService;
  let httpServer: Server;

  const s3Service = {
    copyObject: jest.fn(),
    deleteObjects: jest.fn(),
    deleteObject: jest.fn(),
    sha256OfObject: jest.fn(),
    headObject: jest.fn(),
    getPresignedUploadUrl: jest.fn(),
    getPresignedDownloadUrl: jest.fn(),
  };

  /**
   * The stand-in database's answers to the saga's raw statements. The request
   * claim succeeds with `requestClaim` (null: another pass holds the row);
   * each reconciler claim hands out the next of `reconcilerQueue`.
   */
  let requestClaim: Partial<ClaimedDeletion> | null;
  // Rows the reconciler may claim; `held` stands for an unexpired claim of another pass.
  let pendingStore: (ClaimedDeletion & { held?: boolean })[];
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
  /** The stand-in database's AccountDeletionOutbox table. */
  type OutboxRow = { id: string; userId: string; action: string; s3Key: string; attempts: number; createdAt: Date };
  let outboxStore: OutboxRow[];
  const answerOutbox = () => {
    let nextId = 0;
    prisma.accountDeletionOutbox.createMany.mockImplementation(((args: {
      data: Omit<OutboxRow, "id" | "attempts" | "createdAt">[];
    }) => {
      const fresh = args.data.filter(
        (row) => !outboxStore.some((kept) => kept.action === row.action && kept.s3Key === row.s3Key),
      );
      outboxStore.push(
        ...fresh.map((row) => ({ ...row, id: String(nextId++).padStart(8, "0"), attempts: 0, createdAt: new Date() })),
      );
      return Promise.resolve({ count: fresh.length });
    }) as never);
    prisma.accountDeletionOutbox.findMany.mockImplementation(((args: {
      where: { action: string; userId?: string; createdAt?: { lt: Date }; id?: { gt: string } };
      take: number;
    }) => {
      const { action, userId, createdAt, id } = args.where;
      return Promise.resolve(
        outboxStore
          .filter((row) => row.action === action)
          .filter((row) => userId === undefined || row.userId === userId)
          .filter((row) => createdAt === undefined || row.createdAt < createdAt.lt)
          .filter((row) => id === undefined || row.id > id.gt)
          .sort((a, b) => a.id.localeCompare(b.id))
          .slice(0, args.take),
      );
    }) as never);
    prisma.accountDeletionOutbox.deleteMany.mockImplementation(((args: { where: { id: { in: string[] } } }) => {
      const before = outboxStore.length;
      outboxStore = outboxStore.filter((row) => !args.where.id.in.includes(row.id));
      return Promise.resolve({ count: before - outboxStore.length });
    }) as never);
    prisma.accountDeletionOutbox.updateMany.mockImplementation(((args: { where: { id: { in: string[] } } }) => {
      for (const row of outboxStore) if (args.where.id.in.includes(row.id)) row.attempts += 1;
      return Promise.resolve({ count: args.where.id.in.length });
    }) as never);
  };

  const sqlOf = (call: unknown[]) => (call[0] as TemplateStringsArray).join("?");
  const requestClaimCalls = () =>
    prisma.$queryRaw.mock.calls.filter((call) => sqlOf(call).includes('COALESCE("deletionStartedAt"'));
  const answerRawStatements = () => {
    prisma.$queryRaw.mockImplementation(((strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join("?");
      if (sql.includes('COALESCE("deletionStartedAt"')) {
        if (!requestClaim) return Promise.resolve([]);
        const policy = values.find((value) => value === "KEEP" || value === "DELETE") as AccountDeletionPhotoPolicy;
        return Promise.resolve([claimedRow({ deletionPhotoPolicy: policy, ...requestClaim })]);
      }
      if (sql.includes("SKIP LOCKED")) {
        const maxAttempts = values.find((value) => typeof value === "number") as number;
        const skip = (values.find((value) => Array.isArray(value)) as string[] | undefined) ?? [];
        const next = pendingStore.find(
          (row) => !row.held && row.deletionAttempts < maxAttempts && !skip.includes(row.id),
        );
        if (!next) return Promise.resolve([]);
        return Promise.resolve([{ ...next, held: undefined }]);
      }
      // The claim's release and the row lock before the tombstone.
      return Promise.resolve([]);
    }) as never);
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
    usersService = app.get(UsersService);
    httpServer = app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    // mockReset (unlike jest.clearAllMocks) also removes mockResolvedValue
    // implementations, preventing stubs from leaking between tests
    mockReset(prisma);
    // Nobody is a moderator, so no report is kept for a verdict of its own.
    prisma.staff.findMany.mockResolvedValue([]);
    mockReset(auth0Management);
    mockReset(appleSiwa);
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
    requestClaim = {};
    pendingStore = [];
    answerRawStatements();
    outboxStore = [];
    answerOutbox();
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
    // Account deletion checks Auth0 (and Apple) can finish it before anything else.
    auth0Management.checkAccess.mockResolvedValue({ ok: true });
    appleSiwa.revocationProblem.mockReturnValue(null);
    // Prep sweeps events and photos before the Auth0 call; an account with
    // nothing to settle is the default for these cases.
    prisma.eventAccess.findMany.mockResolvedValue([]);
    prisma.photo.findMany.mockResolvedValue([]);
    // Prep also closes member reports about the account; none by default.
    prisma.report.updateMany.mockResolvedValue({ count: 0 });
    // Account deletion scrubs the subject username off evidence about it.
    prisma.reportEvidence.updateMany.mockResolvedValue({ count: 0 });
    prisma.report.findMany.mockResolvedValue([]);
    prisma.event.findMany.mockResolvedValue([]);
    prisma.photo.deleteMany.mockResolvedValue({ count: 0 });
    prisma.photo.updateMany.mockResolvedValue({ count: 0 });
    // No recent username changes: the username can be changed now.
    prisma.usernameChange.findMany.mockResolvedValue([]);
    prisma.report.findMany.mockResolvedValue([]);
    for (const method of Object.values(s3Service)) method.mockReset();
    s3Service.deleteObjects.mockResolvedValue({ deleted: [], failed: [] });
    s3Service.copyObject.mockResolvedValue({ sha256: null });
    s3Service.headObject.mockResolvedValue({ exists: true });
    s3Service.deleteObject.mockResolvedValue(undefined);
    s3Service.sha256OfObject.mockResolvedValue(IMAGE_SHA256);
    // Those bytes are of no image the platform removed.
    prisma.reportEvidence.findMany.mockResolvedValue([]);
    s3Service.getPresignedUploadUrl.mockResolvedValue(AVATAR_UPLOAD_URL);
    s3Service.getPresignedDownloadUrl.mockResolvedValue(AVATAR_URL);
  });

  describe("POST /users/me/onboarding", () => {
    const path = `${USERS_BASE_PATH}/me/onboarding`;

    it("returns 201 and the onboarded user profile on success", async () => {
      const payload = createUserDetailsPayload();
      const onboardedUser = buildUserWithDetails();

      prisma.user.findUnique.mockResolvedValue(buildUserWithoutDetails());
      prisma.user.update.mockResolvedValue(onboardedUser);

      const response = await request(httpServer).post(path).set(authHeader()).send(payload).expect(201);

      const body = response.body as WrappedResponse<{
        id: string;
        isOnboarded: boolean;
        details: { username: string; name: string; createdAt: string; updatedAt: string };
        createdAt: string;
        updatedAt: string;
      }>;

      expect(body.data).toMatchObject({
        id: TEST_USER_ID,
        isOnboarded: true,
        details: {
          username: payload.username,
          name: payload.name,
        },
      });
      expect(body.data.details).not.toHaveProperty("email");
      expect(body.meta.path).toBe(path);
      expect(body.meta.timestamp).toEqual(expect.any(String));

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: TEST_USER_ID },
        data: {
          termsAcceptedAt: expect.any(Date) as unknown,
          details: {
            create: {
              username: payload.username,
              name: payload.name,
            },
          },
        },
        include: userWithDetailsInclude,
      });
    });

    it("returns 400 when username is omitted", async () => {
      const response = await request(httpServer).post(path).set(authHeader()).send({ name: "Jane Doe" }).expect(400);

      const body = response.body as ErrorResponse;
      expect(body.message).toBeDefined();
      expect(body.meta.path).toBe(path);
    });

    it("returns 400 when the username is reserved", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithoutDetails());

      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send(createUserDetailsPayload({ username: "admin" }))
        .expect(400);

      const body = response.body as ErrorResponse;
      expect(body).toMatchObject({
        code: "USERNAME_RESERVED",
        message: resolveApiErrorMessage("USERNAME_RESERVED", { username: "admin" }),
      });
    });

    it("returns 409 with USERNAME_TAKEN when username create races", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithoutDetails());
      prisma.user.update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
          code: "P2002",
          clientVersion: "7.8.0",
        }),
      );

      const payload = createUserDetailsPayload();
      const response = await request(httpServer).post(path).set(authHeader()).send(payload).expect(409);

      const body = response.body as ErrorResponse;
      expect(body).toMatchObject({
        code: "USERNAME_TAKEN",
        message: resolveApiErrorMessage("USERNAME_TAKEN", { username: payload.username }),
      });
    });

    it("returns 400 and onboards nobody when acceptedTerms is omitted", async () => {
      const { acceptedTerms, ...withoutTerms } = createUserDetailsPayload();
      void acceptedTerms;

      await request(httpServer).post(path).set(authHeader()).send(withoutTerms).expect(400);

      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it("returns 201 and records the acceptance time when acceptedTerms is true", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithoutDetails());
      prisma.user.update.mockResolvedValue(buildUserWithDetails({ termsAcceptedAt: TEST_NOW }));

      await request(httpServer).post(path).set(authHeader()).send(createUserDetailsPayload()).expect(201);

      const [args] = prisma.user.update.mock.calls[0];
      expect(args.data.termsAcceptedAt).toEqual(expect.any(Date));
    });

    it("returns 400 when acceptedTerms is anything but true", async () => {
      await request(httpServer)
        .post(path)
        .set(authHeader())
        .send({ ...createUserDetailsPayload(), acceptedTerms: false })
        .expect(400);

      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it("returns 400 when the payload fails validation", async () => {
      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send({ name: "", username: "ab" })
        .expect(400);

      const body = response.body as ErrorResponse;
      expect(body.message).toBeDefined();
      expect(body.meta.path).toBe(path);
    });

    it("returns 400 when email is sent as an unknown property", async () => {
      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send({
          ...createUserDetailsPayload(),
          email: "jane@example.com",
        })
        .expect(400);

      const body = response.body as ErrorResponse;
      expect(body.message).toBeDefined();
      expect(body.meta.path).toBe(path);
    });

    it("returns 400 when unknown properties are sent", async () => {
      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send({
          ...createUserDetailsPayload(),
          unexpectedField: "should-not-be-here",
        })
        .expect(400);

      const body = response.body as ErrorResponse;
      expect(body.message).toBeDefined();
      expect(body.meta.path).toBe(path);
    });

    it("returns 401 when the access token is missing", async () => {
      const response = await request(httpServer).post(path).send(createUserDetailsPayload()).expect(401);

      const body = response.body as ErrorResponse;
      expect(body.message).toBeDefined();
      expect(body.meta.path).toBe(path);
    });

    it("returns 409 when onboarding was already completed", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());

      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send(createUserDetailsPayload())
        .expect(409);

      const body = response.body as ErrorResponse;
      expect(body).toMatchObject({
        code: "DETAILS_ALREADY_EXIST",
        message: resolveApiErrorMessage("DETAILS_ALREADY_EXIST"),
      });
      expect(body.meta.path).toBe(path);
    });

    it('trims and lowercases the username before storing it (" Jane.Doe " is stored as jane.doe)', async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithoutDetails());
      prisma.user.update.mockResolvedValue(buildUserWithDetails());

      await request(httpServer)
        .post(path)
        .set(authHeader())
        .send(createUserDetailsPayload({ username: " Jane.Doe " }))
        .expect(201);

      const [args] = prisma.user.update.mock.calls[0];
      expect(args.data.details).toEqual({ create: { username: "jane.doe", name: "Jane Doe" } });
    });

    it("accepts a 30-character username and refuses 31 characters with 400 BAD_REQUEST", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithoutDetails());
      prisma.user.update.mockResolvedValue(buildUserWithDetails());

      await request(httpServer)
        .post(path)
        .set(authHeader())
        .send(createUserDetailsPayload({ username: "j".repeat(30) }))
        .expect(201);
      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send(createUserDetailsPayload({ username: "j".repeat(31) }))
        .expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.user.update).toHaveBeenCalledTimes(1);
    });

    it("refuses a name of 256 characters with 400 BAD_REQUEST and onboards nobody", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithoutDetails());

      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send(createUserDetailsPayload({ name: "n".repeat(256) }))
        .expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it("stores the name without surrounding spaces", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithoutDetails());
      prisma.user.update.mockResolvedValue(buildUserWithDetails());

      await request(httpServer)
        .post(path)
        .set(authHeader())
        .send(createUserDetailsPayload({ name: "  Jane Doe  " }))
        .expect(201);

      const [args] = prisma.user.update.mock.calls[0];
      expect(args.data.details).toEqual({ create: { username: "jane.doe", name: "Jane Doe" } });
    });

    it("refuses a name of only spaces with 400 BAD_REQUEST", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithoutDetails());
      prisma.user.update.mockResolvedValue(buildUserWithDetails());

      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send(createUserDetailsPayload({ name: "   " }))
        .expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe("GET /users/username-availability", () => {
    const path = `${USERS_BASE_PATH}/username-availability`;
    type Availability = WrappedResponse<{
      username: string;
      available: boolean;
      reason: string | null;
      suggestions: string[];
    }>;

    it("returns available for a free username", async () => {
      prisma.userDetails.findFirst.mockResolvedValue(null);

      const response = await request(httpServer)
        .get(path)
        .query({ username: "Jane.Doe" })
        .set(authHeader())
        .expect(200);

      expect((response.body as Availability).data).toEqual({
        username: "jane.doe",
        available: true,
        reason: null,
        suggestions: [],
      });
    });

    it("returns INVALID_FORMAT for a short username", async () => {
      const response = await request(httpServer).get(path).query({ username: "ab" }).set(authHeader()).expect(200);

      expect((response.body as Availability).data).toEqual({
        username: "ab",
        available: false,
        reason: "INVALID_FORMAT",
        suggestions: [],
      });
      expect(prisma.userDetails.findFirst).not.toHaveBeenCalled();
    });

    it("returns RESERVED for a reserved username, with free alternatives", async () => {
      prisma.userDetails.findMany.mockResolvedValue([]);

      const response = await request(httpServer).get(path).query({ username: "support" }).set(authHeader()).expect(200);

      const { data } = response.body as Availability;
      expect(data).toMatchObject({ username: "support", available: false, reason: "RESERVED" });
      expect(data.suggestions).toHaveLength(4);
    });

    it("returns TAKEN with free names built from the name", async () => {
      prisma.userDetails.findFirst.mockResolvedValue({ userId: "other-user" } as never);
      prisma.userDetails.findMany.mockResolvedValue([{ username: "maya.chen" }] as never);

      const response = await request(httpServer)
        .get(path)
        .query({ username: "maya", name: "Maya Chen" })
        .set(authHeader())
        .expect(200);

      const { data } = response.body as Availability;
      expect(data).toMatchObject({ username: "maya", available: false, reason: "TAKEN" });
      expect(data.suggestions.slice(0, 2)).toEqual(["mayachen", "maya_c"]);
      expect(data.suggestions).not.toContain("maya.chen");
    });

    it("returns 400 for a name longer than the column", async () => {
      await request(httpServer)
        .get(path)
        .query({ username: "maya", name: "m".repeat(256) })
        .set(authHeader())
        .expect(400);
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).get(path).query({ username: "jane.doe" }).expect(401);
    });

    it("returns 400 BAD_REQUEST when username is missing", async () => {
      const response = await request(httpServer).get(path).query({ name: "Jane Doe" }).set(authHeader()).expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.userDetails.findFirst).not.toHaveBeenCalled();
    });

    it("returns 400 BAD_REQUEST for an unknown query parameter", async () => {
      const response = await request(httpServer)
        .get(path)
        .query({ username: "jane.doe", email: "jane@example.com" })
        .set(authHeader())
        .expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.userDetails.findFirst).not.toHaveBeenCalled();
    });

    it("accepts a valid 30-character username sent with surrounding spaces, as onboarding does", async () => {
      prisma.userDetails.findFirst.mockResolvedValue(null);
      const username = "j".repeat(30);

      const response = await request(httpServer)
        .get(path)
        .query({ username: ` ${username} ` })
        .set(authHeader())
        .expect(200);

      expect((response.body as Availability).data).toEqual({
        username,
        available: true,
        reason: null,
        suggestions: [],
      });
    });
  });

  describe("GET /users/me", () => {
    const path = `${USERS_BASE_PATH}/me`;

    it("returns 200 and the current user profile", async () => {
      const user = buildUserWithDetails();
      prisma.user.findUnique.mockResolvedValue(user);

      const response = await request(httpServer).get(path).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<{
        id: string;
        isOnboarded: boolean;
        details: { username: string; name: string } | null;
      }>;

      expect(body.data).toMatchObject({
        id: TEST_USER_ID,
        isOnboarded: true,
        details: {
          username: user.details!.username,
          name: user.details!.name,
        },
      });
      expect(body.data.details).not.toHaveProperty("email");
      expect(body.meta.path).toBe(path);

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: TEST_USER_ID },
        include: userWithDetailsInclude,
      });
    });

    it("returns 401 when the access token is missing", async () => {
      const response = await request(httpServer).get(path).expect(401);

      const body = response.body as ErrorResponse;
      expect(body.message).toBeDefined();
      expect(body.meta.path).toBe(path);
    });

    it("returns 404 when the authenticated user does not exist", async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).get(path).set(authHeader()).expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
      expect(body.meta.path).toBe(path);
    });
  });

  describe("avatar", () => {
    const uploadUrlPath = `${USERS_BASE_PATH}/me/avatar/upload-url`;
    const avatarPath = `${USERS_BASE_PATH}/me/avatar`;

    const buildUserWithAvatar = (avatarS3Key: string | null) => {
      const user = buildUserWithDetails();
      return { ...user, details: { ...user.details!, avatarS3Key } };
    };

    const uploadedObject = (contentType = "image/jpeg") => ({
      exists: true,
      contentType,
      sizeBytes: 204800,
      lastModified: new Date(),
    });

    type ProfileBody = WrappedResponse<{ details: { avatarUrl: string | null } | null }>;

    describe("GET /users/me", () => {
      it("returns a presigned avatarUrl and never the S3 key", async () => {
        prisma.user.findUnique.mockResolvedValue(buildUserWithAvatar(AVATAR_S3_KEY));

        const response = await request(httpServer).get(`${USERS_BASE_PATH}/me`).set(authHeader()).expect(200);

        expect((response.body as ProfileBody).data.details?.avatarUrl).toBe(AVATAR_URL);
        expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledWith(expect.objectContaining({ key: AVATAR_S3_KEY }));
        expect(JSON.stringify(response.body)).not.toContain("avatarS3Key");
      });

      it("returns a null avatarUrl when none is set", async () => {
        prisma.user.findUnique.mockResolvedValue(buildUserWithAvatar(null));

        const response = await request(httpServer).get(`${USERS_BASE_PATH}/me`).set(authHeader()).expect(200);

        expect((response.body as ProfileBody).data.details).toMatchObject({ avatarUrl: null });
        expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
      });
    });

    describe("POST /users/me/avatar/upload-url", () => {
      const payload = { contentType: "image/jpeg", sizeBytes: 204800 };

      it("returns 201 with an upload id and a URL signed for the caller's own key", async () => {
        prisma.user.findUnique.mockResolvedValue(buildUserWithAvatar(null));

        const response = await request(httpServer).post(uploadUrlPath).set(authHeader()).send(payload).expect(201);

        const body = response.body as WrappedResponse<{ uploadId: string; uploadUrl: string; expiresAt: string }>;
        expect(body.data).toEqual({
          uploadId: expect.any(String) as string,
          uploadUrl: AVATAR_UPLOAD_URL,
          expiresAt: expect.any(String) as string,
        });
        expect(body.meta.path).toBe(uploadUrlPath);
        expect(s3Service.getPresignedUploadUrl).toHaveBeenCalledWith(
          expect.objectContaining({
            key: buildImageS3Key(USER_AVATAR_S3_KEY_PREFIX, TEST_USER_ID, body.data.uploadId),
            contentType: payload.contentType,
            contentLength: payload.sizeBytes,
          }),
        );
      });

      it.each([
        ["an unsupported content type", { ...payload, contentType: "image/heic" }],
        ["an oversize file", { ...payload, sizeBytes: MAX_IMAGE_SIZE_BYTES + 1 }],
        ["an empty file", { ...payload, sizeBytes: 0 }],
        ["a client-supplied key", { ...payload, key: "avatars/someone-else/x" }],
      ])("returns 400 for %s", async (_label, body) => {
        await request(httpServer).post(uploadUrlPath).set(authHeader()).send(body).expect(400);

        expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
      });

      it("returns 422 before onboarding", async () => {
        prisma.user.findUnique.mockResolvedValue(buildUserWithoutDetails());

        const response = await request(httpServer).post(uploadUrlPath).set(authHeader()).send(payload).expect(422);

        expect(response.body).toMatchObject({
          code: "ONBOARDING_INCOMPLETE",
          message: resolveApiErrorMessage("ONBOARDING_INCOMPLETE"),
        });
        expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
      });

      it("returns 401 when the access token is missing", async () => {
        await request(httpServer).post(uploadUrlPath).send(payload).expect(401);
      });
    });

    describe("PUT /users/me/avatar", () => {
      const payload = { uploadId: AVATAR_UPLOAD_ID };

      it("returns 200 with the profile carrying the new avatarUrl", async () => {
        prisma.user.findUnique
          .mockResolvedValueOnce(buildUserWithAvatar(null))
          .mockResolvedValueOnce(buildUserWithAvatar(AVATAR_S3_KEY));
        prisma.userDetails.updateMany.mockResolvedValue({ count: 1 });
        s3Service.headObject.mockResolvedValue(uploadedObject());

        const response = await request(httpServer).put(avatarPath).set(authHeader()).send(payload).expect(200);

        const body = response.body as ProfileBody;
        expect(body.data.details?.avatarUrl).toBe(AVATAR_URL);
        expect(body.meta.path).toBe(avatarPath);
        expect(s3Service.headObject).toHaveBeenCalledWith(AVATAR_S3_KEY);
        expect(prisma.userDetails.updateMany).toHaveBeenCalledWith({
          where: { userId: TEST_USER_ID, avatarS3Key: null },
          data: { avatarS3Key: AVATAR_S3_KEY, avatarSha256: IMAGE_SHA256 },
        });
      });

      it("returns 404 when nothing was uploaded for the id", async () => {
        prisma.user.findUnique.mockResolvedValue(buildUserWithAvatar(null));
        s3Service.headObject.mockResolvedValue({ exists: false });

        const response = await request(httpServer).put(avatarPath).set(authHeader()).send(payload).expect(404);

        expect((response.body as ErrorResponse).message).toBe(
          resolveApiErrorMessage("IMAGE_UPLOAD_NOT_FOUND", { uploadId: AVATAR_UPLOAD_ID }),
        );
        expect(prisma.userDetails.updateMany).not.toHaveBeenCalled();
      });

      it("returns 422 and discards an object of a disallowed type", async () => {
        prisma.user.findUnique.mockResolvedValue(buildUserWithAvatar(null));
        s3Service.headObject.mockResolvedValue(uploadedObject("image/gif"));

        const response = await request(httpServer).put(avatarPath).set(authHeader()).send(payload).expect(422);

        expect((response.body as ErrorResponse).message).toBe(
          resolveApiErrorMessage("IMAGE_UPLOAD_REJECTED", { uploadId: AVATAR_UPLOAD_ID }),
        );
        expect(s3Service.deleteObject).toHaveBeenCalledWith(AVATAR_S3_KEY);
        expect(prisma.userDetails.updateMany).not.toHaveBeenCalled();
      });

      it("returns 422 and discards the bytes of an image the platform removed", async () => {
        prisma.user.findUnique.mockResolvedValue(buildUserWithAvatar(null));
        s3Service.headObject.mockResolvedValue(uploadedObject());
        prisma.reportEvidence.findMany.mockResolvedValue([{ sha256: IMAGE_SHA256, reportId: "removal-1" }] as never);

        const response = await request(httpServer).put(avatarPath).set(authHeader()).send(payload).expect(422);

        expect(response.body).toMatchObject({ code: "PHOTO_REJECTED_MATCHES_REMOVED_IMAGE" });
        expect(s3Service.deleteObject).toHaveBeenCalledWith(AVATAR_S3_KEY);
        expect(prisma.userDetails.updateMany).not.toHaveBeenCalled();
      });

      it.each([
        ["a non-UUID upload id", { uploadId: "../someone-else" }],
        ["a client-supplied key", { uploadId: AVATAR_UPLOAD_ID, key: "avatars/someone-else/x" }],
        ["an empty body", {}],
      ])("returns 400 for %s", async (_label, body) => {
        await request(httpServer).put(avatarPath).set(authHeader()).send(body).expect(400);

        expect(s3Service.headObject).not.toHaveBeenCalled();
      });

      it("returns 422 before onboarding", async () => {
        prisma.user.findUnique.mockResolvedValue(buildUserWithoutDetails());

        const response = await request(httpServer).put(avatarPath).set(authHeader()).send(payload).expect(422);

        expect(response.body).toMatchObject({
          code: "ONBOARDING_INCOMPLETE",
          message: resolveApiErrorMessage("ONBOARDING_INCOMPLETE"),
        });
        expect(s3Service.headObject).not.toHaveBeenCalled();
      });

      it("returns 401 when the access token is missing", async () => {
        await request(httpServer).put(avatarPath).send(payload).expect(401);
      });
    });

    describe("DELETE /users/me/avatar", () => {
      it("returns 204 after clearing the column and deleting the object", async () => {
        prisma.user.findUnique.mockResolvedValue(buildUserWithAvatar(AVATAR_S3_KEY));
        prisma.userDetails.updateMany.mockResolvedValue({ count: 1 });

        await request(httpServer).delete(avatarPath).set(authHeader()).expect(204);

        expect(s3Service.deleteObjects).toHaveBeenCalledWith([AVATAR_S3_KEY]);
        expect(prisma.userDetails.updateMany).toHaveBeenCalledWith({
          where: { userId: TEST_USER_ID, avatarS3Key: AVATAR_S3_KEY },
          data: { avatarS3Key: null, avatarSha256: null },
        });
      });

      it("returns 204 when there is no avatar to remove", async () => {
        prisma.user.findUnique.mockResolvedValue(buildUserWithAvatar(null));

        await request(httpServer).delete(avatarPath).set(authHeader()).expect(204);

        expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      });

      it("returns 422 before onboarding", async () => {
        prisma.user.findUnique.mockResolvedValue(buildUserWithoutDetails());

        await request(httpServer).delete(avatarPath).set(authHeader()).expect(422);
      });

      it("returns 401 when the access token is missing", async () => {
        await request(httpServer).delete(avatarPath).expect(401);
      });
    });

    describe("DELETE /users/me", () => {
      it("purges the avatar object with the rest of the account's objects once prep has committed", async () => {
        prisma.user.findUnique.mockResolvedValue(buildUserWithAvatar(AVATAR_S3_KEY));
        prisma.user.update.mockResolvedValue(buildUserWithAvatar(AVATAR_S3_KEY));
        prisma.userDetails.findUnique.mockResolvedValue({ avatarS3Key: AVATAR_S3_KEY } as never);
        auth0Management.deleteUser.mockResolvedValue(undefined);

        await request(httpServer).delete(`${USERS_BASE_PATH}/me?photos=KEEP`).set(authHeader()).expect(204);

        expect(s3Service.deleteObjects).toHaveBeenCalledWith([AVATAR_S3_KEY]);
        // Through the outbox prep wrote in its transaction, drained as soon as it committed.
        expect(prisma.accountDeletionOutbox.createMany.mock.invocationCallOrder[0]).toBeLessThan(
          s3Service.deleteObjects.mock.invocationCallOrder[0],
        );
        expect(outboxStore).toEqual([]);
      });
    });
  });

  describe("GET /users/me/limits", () => {
    const path = `${USERS_BASE_PATH}/me/limits`;

    type LimitsBody = {
      plan: string;
      limits: { activeEvents: number | null };
      usage: { activeEvents: number };
      nextClosingEvent: { id: string; title: string; galleryClosesAt: string } | null;
      newEvent: {
        plan: string;
        galleryWindowOptions: number[];
        defaultGalleryWindowDays: number | null;
        latestDate: string;
      };
    };

    beforeEach(() => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      prisma.plan.findFirst.mockResolvedValue(buildFreePlan());
    });

    it("returns the plan's active-event limit, the caller's active events and the one that closes first", async () => {
      const galleryClosesAt = new Date("2026-10-20T18:00:00.000Z");
      prisma.event.count.mockResolvedValue(1);
      prisma.event.findFirst.mockResolvedValue({ id: TEST_EVENT_ID, title: "Book Club", galleryClosesAt } as never);

      const response = await request(httpServer).get(path).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<LimitsBody>;
      expect(body.data).toEqual({
        plan: "FREE",
        limits: { activeEvents: 2 },
        usage: { activeEvents: 1 },
        nextClosingEvent: { id: TEST_EVENT_ID, title: "Book Club", galleryClosesAt: galleryClosesAt.toISOString() },
        newEvent: expect.any(Object) as unknown,
      });
      expect(body.meta.path).toBe(path);
    });

    it("tells the create form the gallery lengths, the default and the latest date a new event can have", async () => {
      const day = 24 * 60 * 60 * 1000;
      prisma.event.count.mockResolvedValue(0);
      prisma.event.findFirst.mockResolvedValue(null);

      const response = await request(httpServer).get(path).set(authHeader()).expect(200);

      const { newEvent } = (response.body as WrappedResponse<LimitsBody>).data;
      expect(newEvent).toEqual({
        plan: "FREE",
        galleryWindowOptions: [3, 7, 14, 30],
        defaultGalleryWindowDays: 14,
        latestDate: expect.any(String) as unknown,
      });
      // 12 months from the request: a year, whatever the month.
      expect(new Date(newEvent.latestDate).getTime() - Date.now()).toBeGreaterThan(364 * day);
      expect(new Date(newEvent.latestDate).getTime() - Date.now()).toBeLessThanOrEqual(366 * day);
      expect(prisma.plan.findFirst).toHaveBeenCalledWith({ where: { code: "FREE" }, orderBy: { version: "desc" } });
    });

    it("counts only events the caller created that haven't closed", async () => {
      prisma.event.count.mockResolvedValue(0);
      prisma.event.findFirst.mockResolvedValue(null);

      const response = await request(httpServer).get(path).set(authHeader()).expect(200);

      expect((response.body as WrappedResponse<LimitsBody>).data).toMatchObject({
        usage: { activeEvents: 0 },
        nextClosingEvent: null,
      });
      expect(prisma.event.count).toHaveBeenCalledWith({
        where: expect.objectContaining({ creatorId: TEST_USER_ID, galleryClosedAt: null }) as unknown,
      });
    });

    it("returns 401 without an access token", async () => {
      await request(httpServer).get(path).expect(401);
    });

    it("offers the plan's one length as the default when the plan version has no gallery options", async () => {
      prisma.plan.findFirst.mockResolvedValue(buildFreePlan({ version: 1, galleryWindowOptions: [] }));
      prisma.event.count.mockResolvedValue(0);
      prisma.event.findFirst.mockResolvedValue(null);

      const response = await request(httpServer).get(path).set(authHeader()).expect(200);

      expect((response.body as WrappedResponse<LimitsBody>).data.newEvent).toMatchObject({
        galleryWindowOptions: [30],
        defaultGalleryWindowDays: 30,
      });
    });

    it("returns no gallery lengths and a null default for a plan that never closes", async () => {
      prisma.plan.findFirst.mockResolvedValue(buildFreePlan({ galleryWindowDays: null, galleryWindowOptions: [] }));
      prisma.event.count.mockResolvedValue(0);
      prisma.event.findFirst.mockResolvedValue(null);

      const response = await request(httpServer).get(path).set(authHeader()).expect(200);

      expect((response.body as WrappedResponse<LimitsBody>).data.newEvent).toMatchObject({
        galleryWindowOptions: [],
        defaultGalleryWindowDays: null,
      });
    });
  });

  describe("PATCH /users/me", () => {
    const path = `${USERS_BASE_PATH}/me`;

    describe("username change limit", () => {
      const day = 24 * 60 * 60 * 1000;

      beforeEach(() => {
        prisma.userDetails.findUniqueOrThrow.mockResolvedValue(buildUserWithDetails().details!);
      });

      it("returns 429 USERNAME_CHANGE_LIMITED on a third change within 14 days, and changes nothing", async () => {
        prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
        prisma.usernameChange.findMany.mockResolvedValue([
          { changedAt: new Date(Date.now() - 3 * day) },
          { changedAt: new Date(Date.now() - day) },
        ] as never);

        const response = await request(httpServer)
          .patch(path)
          .set(authHeader())
          .send({ username: "jane.new" })
          .expect(429);

        const body = response.body as ErrorResponse;
        expect(body.code).toBe("USERNAME_CHANGE_LIMITED");
        expect(prisma.user.update).not.toHaveBeenCalled();
        expect(prisma.usernameChange.create).not.toHaveBeenCalled();
      });

      it("records the change and returns 200 while changes are left", async () => {
        const existingUser = buildUserWithDetails();
        prisma.user.findUnique.mockResolvedValue(existingUser);
        prisma.user.update.mockResolvedValue(
          buildUserWithDetails({ details: { ...existingUser.details!, username: "jane.new" } }),
        );

        await request(httpServer).patch(path).set(authHeader()).send({ username: "jane.new" }).expect(200);

        expect(prisma.usernameChange.create).toHaveBeenCalledWith({
          data: { userId: TEST_USER_ID, oldUsername: existingUser.details!.username, newUsername: "jane.new" },
        });
      });

      it("GET /users/me says when the username can be changed again", async () => {
        const oldest = new Date(Date.now() - 3 * day);
        prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
        prisma.usernameChange.findMany.mockResolvedValue([
          { changedAt: oldest },
          { changedAt: new Date(Date.now() - day) },
        ] as never);

        const response = await request(httpServer).get(path).set(authHeader()).expect(200);

        const body = response.body as WrappedResponse<{ details: { usernameChangeAvailableAt: string | null } }>;
        expect(body.data.details.usernameChangeAvailableAt).toBe(new Date(oldest.getTime() + 14 * day).toISOString());
      });
    });

    it("returns 200 and the updated user profile", async () => {
      const existingUser = buildUserWithDetails();
      const payload = updateUserPayload();
      const updatedUser = buildUserWithDetails({
        details: {
          ...existingUser.details!,
          name: payload.name!,
        },
      });

      prisma.user.findUnique.mockResolvedValue(existingUser);
      prisma.userDetails.count.mockResolvedValue(0);
      prisma.user.update.mockResolvedValue(updatedUser);

      const response = await request(httpServer).patch(path).set(authHeader()).send(payload).expect(200);

      const body = response.body as WrappedResponse<{
        id: string;
        details: { name: string };
      }>;

      expect(body.data.id).toBe(TEST_USER_ID);
      expect(body.data.details.name).toBe(payload.name);
      expect(body.meta.path).toBe(path);

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: TEST_USER_ID },
        data: {
          details: {
            update: payload,
          },
        },
        include: userWithDetailsInclude,
      });
    });

    it("returns 400 when the payload contains invalid values", async () => {
      const response = await request(httpServer).patch(path).set(authHeader()).send({ username: "ab" }).expect(400);

      const body = response.body as ErrorResponse;
      expect(body.message).toBeDefined();
      expect(body.meta.path).toBe(path);
    });

    it("returns 400 when email is sent as an unknown property", async () => {
      const response = await request(httpServer)
        .patch(path)
        .set(authHeader())
        .send({ email: "jane@example.com" })
        .expect(400);

      const body = response.body as ErrorResponse;
      expect(body.message).toBeDefined();
      expect(body.meta.path).toBe(path);
    });

    it("returns 400 when unknown properties are sent", async () => {
      const response = await request(httpServer)
        .patch(path)
        .set(authHeader())
        .send({ name: "Valid Name", role: "admin" })
        .expect(400);

      const body = response.body as ErrorResponse;
      expect(body.message).toBeDefined();
      expect(body.meta.path).toBe(path);
    });

    it("returns 401 when the access token is missing", async () => {
      const response = await request(httpServer).patch(path).send(updateUserPayload()).expect(401);

      const body = response.body as ErrorResponse;
      expect(body.message).toBeDefined();
      expect(body.meta.path).toBe(path);
    });

    it("returns 404 when the authenticated user does not exist", async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).patch(path).set(authHeader()).send(updateUserPayload()).expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
      expect(body.meta.path).toBe(path);
    });

    it("returns 422 when onboarding is incomplete", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithoutDetails());

      const response = await request(httpServer).patch(path).set(authHeader()).send(updateUserPayload()).expect(422);

      const body = response.body as ErrorResponse;
      expect(body).toMatchObject({
        code: "ONBOARDING_INCOMPLETE",
        message: resolveApiErrorMessage("ONBOARDING_INCOMPLETE"),
      });
      expect(body.meta.path).toBe(path);
    });

    it("returns 400, not 500, when username is null", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());

      const response = await request(httpServer).patch(path).set(authHeader()).send({ username: null }).expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it("returns 400, not 500, when name is null", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      prisma.user.update.mockRejectedValue(new Error("Argument `name` must not be null."));

      const response = await request(httpServer).patch(path).set(authHeader()).send({ name: null }).expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it("returns 200 for an empty body and records no username change", async () => {
      const existingUser = buildUserWithDetails();
      prisma.user.findUnique.mockResolvedValue(existingUser);
      prisma.user.update.mockResolvedValue(existingUser);

      const response = await request(httpServer).patch(path).set(authHeader()).send({}).expect(200);

      expect((response.body as WrappedResponse<{ details: { username: string } }>).data.details.username).toBe(
        existingUser.details!.username,
      );
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: TEST_USER_ID },
        data: { details: { update: {} } },
        include: userWithDetailsInclude,
      });
      expect(prisma.usernameChange.create).not.toHaveBeenCalled();
    });
  });

  describe("DELETE /users/me", () => {
    const path = `${USERS_BASE_PATH}/me`;
    // `?photos=` is required: both outcomes are irreversible, so the API never
    // guesses. Requests that are meant to reach the saga carry an explicit
    // choice; the 400 cases cover omitting it and getting it wrong.
    const keepPath = `${path}?photos=${AccountDeletionPhotoPolicy.KEEP}`;

    it("returns 204 when the account deletion saga completes and writes a tombstone", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      auth0Management.deleteUser.mockResolvedValue(undefined);
      prisma.deletedProviderSub.upsert.mockResolvedValue({
        providerSubHash: hashProviderSub(TEST_PROVIDER_SUB),
        formerUserId: TEST_USER_ID,
        deletedAt: TEST_NOW,
        suspendedAt: null,
      });
      prisma.user.delete.mockResolvedValue(buildUserWithDetails());

      await request(httpServer).delete(keepPath).set(authHeader()).expect(204);

      expect(auth0Management.deleteUser).toHaveBeenCalledWith(TEST_PROVIDER_SUB);
      // Two transactions: prep, then the tombstone with the row delete.
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(prisma.deletedProviderSub.upsert).toHaveBeenCalledWith({
        where: { providerSubHash: hashProviderSub(TEST_PROVIDER_SUB) },
        create: { providerSubHash: hashProviderSub(TEST_PROVIDER_SUB), formerUserId: TEST_USER_ID, suspendedAt: null },
        update: { formerUserId: TEST_USER_ID, deletedAt: expect.any(Date) as Date, suspendedAt: null },
      });
      expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: TEST_USER_ID } });
      expect(prisma.deletedProviderSub.upsert.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.user.delete.mock.invocationCallOrder[0],
      );
    });

    it("carries a suspended, banned account's suspension and bans onto the tombstone", async () => {
      const suspendedAt = new Date("2026-06-01T09:00:00.000Z");
      const bannedAt = new Date("2026-05-20T09:00:00.000Z");
      const providerSubHash = hashProviderSub(TEST_PROVIDER_SUB);
      // The controller's load, then the saga's locked read of what to carry.
      prisma.user.findUnique
        .mockResolvedValueOnce(buildUserWithDetails({ suspendedAt }))
        .mockResolvedValueOnce({ suspendedAt, eventBans: [{ eventId: TEST_EVENT_ID, createdAt: bannedAt }] } as never);
      auth0Management.deleteUser.mockResolvedValue(undefined);
      prisma.user.delete.mockResolvedValue(buildUserWithDetails());

      // Suspended accounts may still delete themselves.
      await request(httpServer).delete(keepPath).set(authHeader()).expect(204);

      expect(prisma.deletedProviderSub.upsert).toHaveBeenCalledWith({
        where: { providerSubHash },
        create: { providerSubHash, formerUserId: TEST_USER_ID, suspendedAt },
        update: { formerUserId: TEST_USER_ID, deletedAt: expect.any(Date) as Date, suspendedAt },
      });
      expect(prisma.carriedBan.createMany).toHaveBeenCalledWith({
        data: [{ providerSubHash, eventId: TEST_EVENT_ID, bannedAt }],
        skipDuplicates: true,
      });
      expect(prisma.carriedBan.createMany.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.user.delete.mock.invocationCallOrder[0],
      );
    });

    it("stamps the caller's KEEP choice with the intent and keeps uploaded photos", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      prisma.photo.updateMany.mockResolvedValue({ count: 3 });
      auth0Management.deleteUser.mockResolvedValue(undefined);
      prisma.user.delete.mockResolvedValue(buildUserWithDetails());

      await request(httpServer).delete(keepPath).set(authHeader()).expect(204);

      // The intent, the choice and the claim go in one statement.
      expect(requestClaimCalls()).toHaveLength(1);
      expect(requestClaimCalls()[0]).toContain(AccountDeletionPhotoPolicy.KEEP);
      expect(prisma.photo.updateMany).toHaveBeenCalledWith({
        where: { addedById: TEST_USER_ID },
        data: { addedById: null },
      });
    });

    it("removes uploaded photos and purges their objects with ?photos=DELETE", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      prisma.photo.findMany.mockImplementation(((args: { where: { status?: PhotoStatus } }) =>
        Promise.resolve(
          args.where.status === PhotoStatus.PENDING
            ? [{ id: "pending", s3Key: "photos/u/e/pending" }]
            : [{ id: TEST_PHOTO_ID, s3Key: "photos/u/e/ready" }],
        )) as never);
      prisma.report.updateMany.mockResolvedValue({ count: 1 });
      // The first lookup only says which events to lock.
      prisma.report.findMany.mockResolvedValueOnce([]);
      prisma.report.findMany.mockResolvedValueOnce([
        {
          id: "r-1",
          photoId: TEST_PHOTO_ID,
          queue: "ORGANIZERS",
          reason: "SPAM",
          reporterId: null,
          reportedUserId: TEST_USER_ID,
        },
      ] as never);
      auth0Management.deleteUser.mockResolvedValue(undefined);
      prisma.user.delete.mockResolvedValue(buildUserWithDetails());

      await request(httpServer)
        .delete(path)
        .query({ photos: AccountDeletionPhotoPolicy.DELETE })
        .set(authHeader())
        .expect(204);

      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { addedById: TEST_USER_ID } });
      expect(prisma.photo.updateMany).not.toHaveBeenCalled();
      // The deleted photos' OPEN reports are closed, not left waiting for a verdict.
      expect(prisma.report.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: { in: ["r-1"] }, status: "OPEN" },
          data: expect.objectContaining({ status: "TARGET_GONE", closedReason: "PHOTO_DELETED" }) as unknown,
        }),
      );
      // Objects go once prep's transaction, which removed their rows, has committed.
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(
        withPhotoDerivatives("photos/u/e/pending", "photos/u/e/ready"),
      );
      expect(prisma.photo.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
        s3Service.deleteObjects.mock.invocationCallOrder[0],
      );
      expect(outboxStore).toEqual([]);
    });

    it("still returns 204 when the S3 purge fails", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      prisma.photo.findMany.mockResolvedValue([{ s3Key: "photos/u/e/pending" }] as never);
      auth0Management.deleteUser.mockResolvedValue(undefined);
      prisma.user.delete.mockResolvedValue(buildUserWithDetails());
      s3Service.deleteObjects.mockRejectedValue(new Error("s3 down"));

      await request(httpServer).delete(keepPath).set(authHeader()).expect(204);

      expect(prisma.user.delete).toHaveBeenCalledTimes(1);
    });

    it("returns 400 when no photo policy is given and touches nothing", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());

      const response = await request(httpServer).delete(path).set(authHeader()).expect(400);

      const body = response.body as ErrorResponse;
      expect(body.message).toBeDefined();
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(auth0Management.deleteUser).not.toHaveBeenCalled();
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it("returns 400 for an unknown photo policy and touches nothing", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());

      await request(httpServer).delete(path).query({ photos: "archive" }).set(authHeader()).expect(400);

      expect(auth0Management.deleteUser).not.toHaveBeenCalled();
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it("returns 400 when photos is sent twice, and touches nothing", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());

      const response = await request(httpServer)
        .delete(`${path}?photos=KEEP&photos=DELETE`)
        .set(authHeader())
        .expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(requestClaimCalls()).toHaveLength(0);
      expect(auth0Management.checkAccess).not.toHaveBeenCalled();
      expect(auth0Management.deleteUser).not.toHaveBeenCalled();
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it("returns 500 and leaves the database row when Auth0 deletion fails after intent is stamped", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      auth0Management.deleteUser.mockRejectedValue(
        new InternalServerErrorException(`Failed to delete Auth0 user "${TEST_PROVIDER_SUB}"`),
      );

      await request(httpServer).delete(keepPath).set(authHeader()).expect(500);

      expect(prisma.user.updateMany).not.toHaveBeenCalled();
      // Prep has its own transaction; what must not happen is the tombstone.
      expect(prisma.deletedProviderSub.upsert).not.toHaveBeenCalled();
      expect(prisma.deletedProviderSub.upsert).not.toHaveBeenCalled();
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it("returns 500 and does not delete the user when tombstone write fails", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      auth0Management.deleteUser.mockResolvedValue(undefined);
      prisma.deletedProviderSub.upsert.mockRejectedValue(new Error("Tombstone write failed"));

      await request(httpServer).delete(keepPath).set(authHeader()).expect(500);

      expect(prisma.deletedProviderSub.upsert).toHaveBeenCalled();
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it("does not touch Apple for an identity from another connection", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      auth0Management.deleteUser.mockResolvedValue(undefined);
      prisma.user.delete.mockResolvedValue(buildUserWithDetails());

      await request(httpServer).delete(keepPath).set(authHeader()).expect(204);

      expect(auth0Management.getIdentityProviderTokens).not.toHaveBeenCalled();
      expect(appleSiwa.revokeToken).not.toHaveBeenCalled();
    });

    describe("Sign in with Apple", () => {
      const appleSub = "apple|001234.abcdef0123456789.0123";

      beforeEach(() => {
        requestClaim = { providerSub: appleSub };
        prisma.user.findUnique.mockResolvedValue(buildUserWithDetails({ providerSub: appleSub }));
        prisma.user.delete.mockResolvedValue(buildUserWithDetails({ providerSub: appleSub }));
        appleSiwa.isRevocationConfigured.mockReturnValue(true);
      });

      it("revokes the Apple refresh token before deleting the Auth0 user", async () => {
        auth0Management.getIdentityProviderTokens.mockResolvedValue([{ refreshToken: "apple-refresh" }]);
        appleSiwa.revokeToken.mockResolvedValue(undefined);
        auth0Management.deleteUser.mockResolvedValue(undefined);

        await request(httpServer).delete(keepPath).set(authHeader()).expect(204);

        expect(auth0Management.getIdentityProviderTokens).toHaveBeenCalledWith(appleSub, "apple");
        expect(appleSiwa.revokeToken).toHaveBeenCalledWith("apple-refresh", "refresh_token");
        expect(appleSiwa.revokeToken.mock.invocationCallOrder[0]).toBeLessThan(
          auth0Management.deleteUser.mock.invocationCallOrder[0],
        );
        expect(auth0Management.deleteUser).toHaveBeenCalledWith(appleSub);
        expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: TEST_USER_ID } });
      });

      it("returns 500 and keeps the Auth0 user when Apple is unreachable, so a retry can still revoke", async () => {
        auth0Management.getIdentityProviderTokens.mockResolvedValue([{ refreshToken: "apple-refresh" }]);
        appleSiwa.revokeToken.mockRejectedValue(new AppleTokenRevocationError("Apple down", true));

        await request(httpServer).delete(keepPath).set(authHeader()).expect(500);

        expect(auth0Management.deleteUser).not.toHaveBeenCalled();
        expect(prisma.deletedProviderSub.upsert).not.toHaveBeenCalled();
        expect(prisma.user.delete).not.toHaveBeenCalled();
        // Intent stays stamped for the retry; auth0DeletedAt is never set.
        expect(prisma.user.updateMany).not.toHaveBeenCalled();
      });

      it("still deletes the account when Apple refuses the revocation outright", async () => {
        auth0Management.getIdentityProviderTokens.mockResolvedValue([{ refreshToken: "apple-refresh" }]);
        appleSiwa.revokeToken.mockRejectedValue(new AppleTokenRevocationError("invalid_client", false));
        auth0Management.deleteUser.mockResolvedValue(undefined);

        await request(httpServer).delete(keepPath).set(authHeader()).expect(204);

        expect(auth0Management.deleteUser).toHaveBeenCalledWith(appleSub);
        expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: TEST_USER_ID } });
      });

      it("returns 503 ACCOUNT_DELETION_UNAVAILABLE and changes nothing when Apple credentials are not configured", async () => {
        appleSiwa.revocationProblem.mockReturnValue("unconfigured");

        const response = await request(httpServer).delete(keepPath).set(authHeader()).expect(503);

        expectApiError(response.body as ErrorResponse, "ACCOUNT_DELETION_UNAVAILABLE");
        expect(requestClaimCalls()).toHaveLength(0);
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(auth0Management.deleteUser).not.toHaveBeenCalled();
      });

      it("returns 503 when the management client cannot read the Apple token", async () => {
        auth0Management.checkAccess.mockResolvedValue({
          ok: false,
          reason: "scope_missing",
          missingScopes: ["read:user_idp_tokens"],
        });

        await request(httpServer).delete(keepPath).set(authHeader()).expect(503);

        expect(auth0Management.checkAccess).toHaveBeenCalledWith([
          "delete:users",
          "read:users",
          "read:user_idp_tokens",
        ]);
        expect(requestClaimCalls()).toHaveLength(0);
      });
    });

    it("returns 401 when the access token is missing", async () => {
      const response = await request(httpServer).delete(path).expect(401);

      const body = response.body as ErrorResponse;
      expect(body.message).toBeDefined();
      expect(body.meta.path).toBe(path);
    });

    it("returns 404 when the authenticated user does not exist", async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).delete(keepPath).set(authHeader()).expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
      expect(body.meta.path).toBe(keepPath);
      expect(auth0Management.deleteUser).not.toHaveBeenCalled();
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });
  });

  describe("GET /users/me/deletion-preview", () => {
    const soloId = "aaaaaaaa-0000-0000-0000-000000000001";
    const sharedId = "aaaaaaaa-0000-0000-0000-000000000002";
    const reviewedId = "aaaaaaaa-0000-0000-0000-000000000003";

    beforeEach(() => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      prisma.eventAccess.findMany.mockResolvedValue([
        { eventId: soloId, event: { title: "Picnic, just me" } },
        { eventId: sharedId, event: { title: "Nadia turns 30" } },
        { eventId: reviewedId, event: { title: "On hold" } },
      ] as never);
      prisma.eventAccess.count.mockResolvedValue(0);
      prisma.eventAccess.findFirst.mockImplementation(((args: { where: { eventId: string } }) =>
        Promise.resolve(args.where.eventId === sharedId ? { id: "successor" } : null)) as never);
      prisma.eventAccess.update.mockResolvedValue({ userId: "successor-user" } as never);
      prisma.$queryRaw.mockImplementation(((strings: TemplateStringsArray, ...values: unknown[]) =>
        Promise.resolve(
          strings.join("?").includes('FROM "Event"')
            ? [{ underReviewAt: values.includes(reviewedId) ? TEST_NOW : null }]
            : [],
        )) as never);
      prisma.report.count.mockResolvedValue(0);
      prisma.event.deleteMany.mockResolvedValue({ count: 1 });
    });

    it("says what deleting the account now would do to each roll it hosts alone, and changes nothing", async () => {
      const response = await request(httpServer)
        .get(`${USERS_BASE_PATH}/me/deletion-preview?photos=DELETE`)
        .set(authHeader())
        .expect(200);

      expect((response.body as WrappedResponse<{ events: unknown[] }>).data.events).toEqual([
        { eventId: soloId, title: "Picnic, just me", outcome: "DELETED" },
        { eventId: sharedId, title: "Nadia turns 30", outcome: "HANDED_OVER" },
        { eventId: reviewedId, title: "On hold", outcome: "KEPT_FOR_REVIEW" },
      ]);
      // A dry run: the transaction is rolled back and nothing outside it runs.
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      expect(auth0Management.deleteUser).not.toHaveBeenCalled();
      expect(requestClaimCalls()).toHaveLength(0);
    });

    it("previews with KEEP when no photo choice is given", async () => {
      await request(httpServer).get(`${USERS_BASE_PATH}/me/deletion-preview`).set(authHeader()).expect(200);

      expect(prisma.photo.updateMany).toHaveBeenCalledWith({
        where: { addedById: TEST_USER_ID },
        data: { addedById: null },
      });
    });

    it("refuses an unknown photo choice", async () => {
      await request(httpServer)
        .get(`${USERS_BASE_PATH}/me/deletion-preview?photos=archive`)
        .set(authHeader())
        .expect(400);
    });

    it("returns 404 when the authenticated user does not exist, and runs no preview", async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      const response = await request(httpServer)
        .get(`${USERS_BASE_PATH}/me/deletion-preview`)
        .set(authHeader())
        .expect(404);

      expectApiError(response.body, NOT_FOUND_CODE);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.eventAccess.findMany).not.toHaveBeenCalled();
    });

    it("returns 401 when the access token is missing", async () => {
      const response = await request(httpServer).get(`${USERS_BASE_PATH}/me/deletion-preview`).expect(401);

      expectApiError(response.body, UNAUTHORIZED_CODE);
      expect(prisma.eventAccess.findMany).not.toHaveBeenCalled();
    });
  });

  describe("account deletion that fails safely and can be retried", () => {
    const keepPath = `${USERS_BASE_PATH}/me?photos=KEEP`;
    const reconciler = () => app.get(AccountDeletionReconcilerService);
    const writes = () => [
      prisma.$queryRaw,
      prisma.$transaction,
      prisma.user.update,
      prisma.user.updateMany,
      prisma.user.delete,
      prisma.eventAccess.update,
      prisma.event.deleteMany,
      prisma.photo.deleteMany,
      prisma.photo.updateMany,
      prisma.report.updateMany,
      prisma.deletedProviderSub.upsert,
    ];
    const auth0Down = () => new InternalServerErrorException(`Failed to delete Auth0 user "${TEST_PROVIDER_SUB}"`);

    it("answers 503 ACCOUNT_DELETION_UNAVAILABLE with an unchanged database when Management credentials are missing", async () => {
      // The real check, on a config with no management client: it decides without calling Auth0.
      const unconfigured = new Auth0ManagementService(
        { get: () => undefined, getOrThrow: () => "tenant.example.auth0.com" } as unknown as ConfigService,
        { setContext: jest.fn(), error: jest.fn() } as unknown as PinoLogger,
      );
      auth0Management.checkAccess.mockImplementation((scopes) => unconfigured.checkAccess(scopes));
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());

      const response = await request(httpServer).delete(keepPath).set(authHeader()).expect(503);

      expectApiError(response.body as ErrorResponse, "ACCOUNT_DELETION_UNAVAILABLE");
      for (const write of writes()) expect(write).not.toHaveBeenCalled();
      expect(auth0Management.deleteUser).not.toHaveBeenCalled();
    });

    it("answers 503 with nothing changed when the management client lacks delete:users", async () => {
      auth0Management.checkAccess.mockResolvedValue({
        ok: false,
        reason: "scope_missing",
        missingScopes: ["delete:users"],
      });
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());

      await request(httpServer).delete(keepPath).set(authHeader()).expect(503);

      for (const write of writes()) expect(write).not.toHaveBeenCalled();
    });

    it("lets the same person retry after Auth0 failed, and the retry finishes the deletion", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      auth0Management.deleteUser.mockRejectedValueOnce(auth0Down());

      await request(httpServer).delete(keepPath).set(authHeader()).expect(500);
      expect(prisma.user.delete).not.toHaveBeenCalled();
      // The failed pass gave its claim back, so the retry can take it at once.
      expect(prisma.$queryRaw.mock.calls.some((call) => sqlOf(call).includes('"deletionClaimedUntil" = NULL'))).toBe(
        true,
      );

      // Second tap: the row is flagged now, and DELETE /users/me is the one route that accepts it.
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails({ deletionStartedAt: TEST_NOW }));
      auth0Management.deleteUser.mockResolvedValue(undefined);
      prisma.user.delete.mockResolvedValue(buildUserWithDetails());

      await request(httpServer).delete(`${USERS_BASE_PATH}/me?photos=DELETE`).set(authHeader()).expect(204);

      expect(requestClaimCalls()).toHaveLength(2);
      expect(auth0Management.deleteUser).toHaveBeenCalledTimes(2);
      expect(prisma.deletedProviderSub.upsert).toHaveBeenCalledTimes(1);
      expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: TEST_USER_ID } });
    });

    it("purges every key after a failed pass under DELETE once the deletion resumes", async () => {
      const readyKeys = ["photos/u/e/ready-1", "photos/u/e/ready-2"];
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      prisma.photo.findMany.mockImplementation(((args: { where: { status?: PhotoStatus } }) =>
        Promise.resolve(
          args.where.status === PhotoStatus.PENDING
            ? [{ s3Key: "photos/u/e/pending" }]
            : readyKeys.map((s3Key, i) => ({ id: `p-${i}`, s3Key })),
        )) as never);
      // First pass: S3 is down for the purge, then Auth0 fails.
      s3Service.deleteObjects.mockRejectedValueOnce(new Error("s3 down"));
      auth0Management.deleteUser.mockRejectedValueOnce(auth0Down());

      await request(httpServer).delete(`${USERS_BASE_PATH}/me?photos=DELETE`).set(authHeader()).expect(500);

      // The rows are gone, but the keys were not only in memory.
      expect(outboxStore.map((row) => row.s3Key).sort()).toEqual(["photos/u/e/pending", ...readyKeys].sort());

      // Resume: prep finds nothing left to delete; the outbox still knows what to purge.
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails({ deletionStartedAt: TEST_NOW }));
      prisma.photo.findMany.mockResolvedValue([]);
      auth0Management.deleteUser.mockResolvedValue(undefined);
      prisma.user.delete.mockResolvedValue(buildUserWithDetails());

      await request(httpServer).delete(`${USERS_BASE_PATH}/me?photos=DELETE`).set(authHeader()).expect(204);

      const purgedKeys = s3Service.deleteObjects.mock.calls.slice(1).flatMap(([keys]) => keys as string[]);
      expect(purgedKeys).toEqual(expect.arrayContaining(withPhotoDerivatives("photos/u/e/pending", ...readyKeys)));
      expect(outboxStore).toEqual([]);
    });

    it("leaves keys a finished deletion could not purge to the reconciler, which drains them", async () => {
      outboxStore.push({
        id: "00000001",
        userId: TEST_USER_ID,
        action: "PURGE",
        s3Key: "photos/u/e/left-behind",
        attempts: 1,
        createdAt: new Date(Date.now() - 60 * 60 * 1000),
      });
      prisma.deletedProviderSub.deleteMany.mockResolvedValue({ count: 0 });
      prisma.deletedProviderSub.findMany.mockResolvedValue([]);

      await expect(reconciler().reconcilePendingDeletions()).resolves.toMatchObject({ outboxPurged: 1 });

      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives("photos/u/e/left-behind"));
      expect(outboxStore).toEqual([]);
    });

    it("KEEP moves the person's kept photos off keys that name them: no former user id in photo responses or URLs", async () => {
      const oldKey = `photos/${TEST_USER_ID}/${TEST_EVENT_ID}/${TEST_PHOTO_ID}`;
      const newKey = `photos/${TEST_EVENT_ID}/${TEST_PHOTO_ID}`;
      const photo = { ...buildPhoto({ s3Key: oldKey }) };
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      prisma.photo.findMany.mockImplementation(((args: { where: { status?: PhotoStatus; eventId?: string } }) =>
        Promise.resolve(
          args.where.status || args.where.eventId ? [] : [{ id: photo.id, eventId: photo.eventId, s3Key: photo.s3Key }],
        )) as never);
      prisma.photo.updateMany.mockImplementation(((args: {
        where: { addedById?: string; id?: string; s3Key?: string };
        data: { addedById?: null; s3Key?: string };
      }) => {
        const matches =
          (args.where.addedById === undefined || photo.addedById === args.where.addedById) &&
          (args.where.id === undefined || photo.id === args.where.id) &&
          (args.where.s3Key === undefined || photo.s3Key === args.where.s3Key);
        if (matches) Object.assign(photo, args.data);
        return Promise.resolve({ count: matches ? 1 : 0 });
      }) as never);
      prisma.reportEvidence.updateMany.mockResolvedValue({ count: 0 });
      auth0Management.deleteUser.mockResolvedValue(undefined);
      prisma.user.delete.mockResolvedValue(buildUserWithDetails());
      s3Service.deleteObjects.mockImplementation((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] }));
      // The re-key reads the row's key; the photo read joins its event.
      prisma.photo.findUnique.mockImplementation(((args: { select?: unknown }) =>
        Promise.resolve(
          args.select
            ? { s3Key: photo.s3Key }
            : {
                ...photo,
                event: {
                  ...buildEvent(),
                  eventAccesses: [buildViewerAccess({ userId: TEST_OTHER_USER_ID })],
                  _count: { eventAccesses: 2 },
                },
              },
        )) as never);

      await request(httpServer).delete(keepPath).set(authHeader()).expect(204);

      expect(photo).toMatchObject({ addedById: null, s3Key: newKey });
      expect(s3Service.copyObject).toHaveBeenCalledWith(oldKey, newKey);
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(oldKey));
      expect(outboxStore).toEqual([]);

      // Another member opens the kept photo.
      prisma.plan.findUnique.mockResolvedValue(buildFreePlan());
      prisma.plan.findFirst.mockResolvedValue(buildFreePlan());
      prisma.report.groupBy.mockResolvedValue([]);
      prisma.userBlock.findMany.mockResolvedValue([]);
      prisma.photo.count.mockResolvedValue(1);
      s3Service.getPresignedDownloadUrl.mockImplementation(({ key }: { key: string }) =>
        Promise.resolve(`https://s3.example/${key}?X-Amz-Signature=1`),
      );

      const response = await request(httpServer)
        .get(`/${API_GLOBAL_PREFIX}/photos/${TEST_PHOTO_ID}`)
        .set(authHeader(TEST_OTHER_ACCESS_TOKEN))
        .expect(200);

      const body = JSON.stringify(response.body);
      expect(body).toContain(newKey);
      expect(body).not.toContain(TEST_USER_ID);
    });

    describe("KEEP with more photos on old keys than a request has time to move", () => {
      const PHOTO_COUNT = 8;
      const photoId = (i: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, "0")}`;
      let photos: { id: string; s3Key: string }[];
      let clockOffset: number;

      const setReconciler = (enabled: boolean) => {
        const config = app.get(ConfigService);
        const real = config.get.bind(config) as (key: string) => unknown;
        jest
          .spyOn(config, "get")
          .mockImplementation((key: string) =>
            key === "users.accountDeletionReconcilerEnabled" ? enabled : real(key),
          );
      };
      const onOldKeys = () => photos.filter((photo) => photo.s3Key.startsWith(`photos/${TEST_USER_ID}/`)).length;

      beforeEach(() => {
        photos = Array.from({ length: PHOTO_COUNT }, (_, i) => ({
          id: photoId(i),
          s3Key: `photos/${TEST_USER_ID}/${TEST_EVENT_ID}/${photoId(i)}`,
        }));
        prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
        prisma.user.delete.mockResolvedValue(buildUserWithDetails());
        prisma.deletedProviderSub.deleteMany.mockResolvedValue({ count: 0 });
        prisma.deletedProviderSub.findMany.mockResolvedValue([]);
        prisma.photo.findMany.mockImplementation(((args: { where: { status?: PhotoStatus; eventId?: string } }) =>
          Promise.resolve(
            args.where.status || args.where.eventId
              ? []
              : photos.map((photo) => ({ ...photo, eventId: TEST_EVENT_ID })),
          )) as never);
        prisma.photo.findUnique.mockImplementation(((args: { where: { id: string } }) =>
          Promise.resolve(photos.find((photo) => photo.id === args.where.id) ?? null)) as never);
        prisma.photo.updateMany.mockImplementation(((args: {
          where: { id?: string; s3Key?: string };
          data: { s3Key?: string };
        }) => {
          const photo = photos.find(({ id, s3Key }) => id === args.where.id && s3Key === args.where.s3Key);
          if (photo && args.data.s3Key) photo.s3Key = args.data.s3Key;
          return Promise.resolve({ count: photo ? 1 : 0 });
        }) as never);
        prisma.reportEvidence.updateMany.mockResolvedValue({ count: 0 });
        s3Service.deleteObjects.mockImplementation((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] }));
        // Each move takes a second; a pass has five.
        clockOffset = 0;
        const realNow = Date.now.bind(Date) as () => number;
        jest.spyOn(Date, "now").mockImplementation(() => realNow() + clockOffset);
        s3Service.copyObject.mockImplementation((from: string) => {
          if (from.startsWith("photos/")) clockOffset += 1000;
          return Promise.resolve({ sha256: null });
        });
      });

      afterEach(() => {
        jest.restoreAllMocks();
      });

      it("finishes the deletion in the request, and the reconciler moves what is left", async () => {
        setReconciler(true);

        await request(httpServer).delete(keepPath).set(authHeader()).expect(204);

        // The account is gone, whatever is still queued.
        expect(auth0Management.deleteUser).toHaveBeenCalledWith(TEST_PROVIDER_SUB);
        expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: TEST_USER_ID } });
        expect(onOldKeys()).toBeGreaterThan(0);
        expect(onOldKeys()).toBeLessThan(PHOTO_COUNT);
        expect(outboxStore).toHaveLength(onOldKeys());

        // The next hourly run, with the row already gone.
        outboxStore.forEach((row) => (row.createdAt = new Date(Date.now() - 60 * 60 * 1000)));
        await expect(reconciler().reconcilePendingDeletions()).resolves.toMatchObject({ scanned: 0, outboxFailed: 0 });

        expect(onOldKeys()).toBe(0);
        expect(outboxStore).toEqual([]);
      });

      it("moves every photo in the request where the reconciler is off", async () => {
        setReconciler(false);

        await request(httpServer).delete(keepPath).set(authHeader()).expect(204);

        expect(onOldKeys()).toBe(0);
        expect(outboxStore).toEqual([]);
        expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: TEST_USER_ID } });
      });
    });

    it("lets a flagged account through on DELETE /users/me only", () => {
      const reflector = app.get(Reflector);
      const allowed = (handler: keyof UsersController) =>
        reflector.get<boolean>(ALLOW_DELETION_IN_PROGRESS_KEY, UsersController.prototype[handler] as () => unknown);

      expect(allowed("removeMe")).toBe(true);
      for (const handler of ["findMe", "updateMe", "getMyLimits", "completeOnboarding"] as const) {
        expect(allowed(handler)).toBeUndefined();
      }
    });

    describe("the reconciler against a live request", () => {
      beforeEach(() => {
        // No tombstones to purge at the end of a pass.
        prisma.deletedProviderSub.deleteMany.mockResolvedValue({ count: 0 });
        prisma.deletedProviderSub.findMany.mockResolvedValue([]);
      });

      const pending = (overrides: Partial<ClaimedDeletion> = {}) =>
        claimedRow({ deletionStartedAt: new Date(Date.now() - 2 * 60 * 60 * 1000), ...overrides });

      it("leaves a deletion a request is running alone, and the request finishes it: one success, no 500", async () => {
        prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
        prisma.user.delete.mockResolvedValue(buildUserWithDetails());
        let releaseAuth0!: () => void;
        const auth0Reached = new Promise<void>((reached) => {
          auth0Management.deleteUser.mockImplementation(() => {
            reached();
            return new Promise<void>((resolve) => (releaseAuth0 = resolve));
          });
        });

        const inFlight = request(httpServer)
          .delete(keepPath)
          .set(authHeader())
          .then((response) => response.status);
        await auth0Reached;

        // The request's claim is live: the reconciler's SKIP LOCKED / lease check passes over the row.
        pendingStore = [{ ...pending(), held: true }];
        const run = await reconciler().reconcilePendingDeletions();
        releaseAuth0();

        expect(run).toMatchObject({ scanned: 0, deleted: 0, failed: 0 });
        await expect(inFlight).resolves.toBe(204);
        expect(prisma.user.delete).toHaveBeenCalledTimes(1);
      });

      it("answers the request 401 ACCOUNT_DELETION_IN_PROGRESS, not 500, while the reconciler holds the row", async () => {
        prisma.user.findUnique.mockResolvedValue(buildUserWithDetails({ deletionStartedAt: TEST_NOW }));
        requestClaim = null;

        const response = await request(httpServer).delete(keepPath).set(authHeader()).expect(401);

        expectApiError(response.body as ErrorResponse, "ACCOUNT_DELETION_IN_PROGRESS");
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(auth0Management.deleteUser).not.toHaveBeenCalled();
      });

      it("answers the request 204 when the reconciler finished the deletion before the request could claim it", async () => {
        prisma.user.findUnique
          .mockResolvedValueOnce(buildUserWithDetails({ deletionStartedAt: TEST_NOW }))
          .mockResolvedValue(null);
        requestClaim = null;

        await request(httpServer).delete(keepPath).set(authHeader()).expect(204);
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it("counts a row a concurrent request deleted first as a success", async () => {
        pendingStore = [pending({ auth0DeletedAt: TEST_NOW })];
        prisma.user.delete.mockRejectedValue(
          new Prisma.PrismaClientKnownRequestError("Record to delete does not exist", {
            code: "P2025",
            clientVersion: "7.8.0",
          }),
        );
        // Gone when the reconciler looks again after the failed delete.
        prisma.user.findUnique.mockResolvedValue(null);

        await expect(reconciler().reconcilePendingDeletions()).resolves.toMatchObject({
          scanned: 1,
          deleted: 1,
          failed: 0,
        });
        expect(prisma.user.update).not.toHaveBeenCalled();
      });

      it("reports deletion_abandoned once after the last attempt, and never picks the row up again", async () => {
        const errorSpy = jest.spyOn(PinoLogger.prototype, "error");
        pendingStore = [pending({ deletionAttempts: 4 })];
        prisma.user.findUnique.mockResolvedValue({ id: TEST_USER_ID } as never);
        prisma.user.update.mockImplementation(((args: { data: { deletionAttempts?: number } }) => {
          if (args.data.deletionAttempts !== undefined) pendingStore[0].deletionAttempts = args.data.deletionAttempts;
          return Promise.resolve({} as never);
        }) as never);
        auth0Management.deleteUser.mockRejectedValue(auth0Down());

        await expect(reconciler().reconcilePendingDeletions()).resolves.toMatchObject({
          scanned: 1,
          failed: 1,
          abandoned: 1,
        });
        await expect(reconciler().reconcilePendingDeletions()).resolves.toMatchObject({ scanned: 0, abandoned: 0 });

        const abandoned = errorSpy.mock.calls.filter(
          ([fields]) => (fields as { event?: string }).event === "user.account.deletion_abandoned",
        );
        expect(abandoned).toHaveLength(1);
        expect(auth0Management.deleteUser).toHaveBeenCalledTimes(1);
        errorSpy.mockRestore();
      });

      it("leaves a deletion younger than ten minutes to its request", async () => {
        await reconciler().reconcilePendingDeletions();

        const claim = prisma.$queryRaw.mock.calls.find((call) => sqlOf(call).includes("SKIP LOCKED"))!;
        const cutoff = JSON.stringify(claim.slice(1)).match(/\d{4}-\d\d-\d\dT[\d:.]+Z/g)!;
        // The first timestamp is the lease, the second the age cutoff.
        expect(Math.abs(new Date(cutoff[1]).getTime() - (Date.now() - 10 * 60 * 1000))).toBeLessThan(60_000);
      });
    });
  });

  describe("what outlives a deleted account (wired services)", () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const daysAgo = (n: number) => new Date(Date.now() - n * DAY_MS);

    it("DELETE /users/me scrubs the account's username off evidence, keeping it only under a running child-safety or law-enforcement hold", async () => {
      prisma.user.findUnique.mockResolvedValue(
        buildUserWithDetails({ deletionStartedAt: TEST_NOW, auth0DeletedAt: TEST_NOW }),
      );
      requestClaim = { auth0DeletedAt: TEST_NOW };
      prisma.user.delete.mockResolvedValue(buildUserWithDetails());

      await request(httpServer).delete(`${USERS_BASE_PATH}/me?photos=KEEP`).set(authHeader()).expect(204);

      const [args] = prisma.reportEvidence.updateMany.mock.calls[0];
      expect(args.where).toMatchObject({ subjectUserId: TEST_USER_ID, subjectUsername: { not: null } });
      expect(args.where?.report).toEqual({
        OR: [
          { holdReason: null },
          { holdReason: { notIn: ["CHILD_SAFETY", "LAW_ENFORCEMENT"] } },
          { holdUntil: null },
          { holdUntil: { lte: expect.any(Date) as Date } },
        ],
      });
      expect(args.data).toEqual({ subjectUsername: null });
    });

    it("the evidence job scrubs what a hold kept once the hold has ended", async () => {
      prisma.reportEvidence.findMany.mockResolvedValue([]);
      prisma.report.findMany.mockResolvedValue([]);
      prisma.$executeRaw.mockResolvedValue(1);

      // The app wires a stand-in EvidenceService; this one is real, on the same Prisma mock and config.
      const evidenceService = new EvidenceService(
        prisma as unknown as PrismaService,
        s3Service as unknown as S3Service,
        app.get(ConfigService),
        { setContext: jest.fn(), info: jest.fn(), error: jest.fn() } as unknown as PinoLogger,
        app.get(IdenticalCopiesService),
      );
      await evidenceService.runEvidenceJob();

      const [strings, reasons] = prisma.$executeRaw.mock.calls[0] as unknown as [TemplateStringsArray, unknown];
      expect(strings.join("?")).toContain(`SET "subjectUsername" = NULL`);
      expect(reasons).toEqual(["CHILD_SAFETY", "LAW_ENFORCEMENT"]);
    });

    describe("the reconciler's tombstone purge", () => {
      const reconciler = () => app.get(AccountDeletionReconcilerService);

      beforeEach(() => {
        prisma.deletedProviderSub.deleteMany.mockResolvedValue({ count: 0 });
        prisma.deletedProviderSub.findMany.mockResolvedValue([]);
      });

      it("drops tombstones that carry nothing 30 days after the deletion", async () => {
        prisma.deletedProviderSub.deleteMany.mockResolvedValueOnce({ count: 4 });

        await expect(reconciler().purgeExpiredTombstones()).resolves.toEqual({ purged: 4, sanctionedKept: 0 });

        const [args] = prisma.deletedProviderSub.deleteMany.mock.calls[0];
        expect(args?.where).toMatchObject({ suspendedAt: null, bans: { none: {} } });
        const cutoff = (args?.where?.deletedAt as { lt: Date }).lt;
        expect(Math.abs(cutoff.getTime() - daysAgo(30).getTime())).toBeLessThan(60_000);
      });

      it("keeps a suspended or banned tombstone a year after the deletion and while a report about the account is kept", async () => {
        prisma.deletedProviderSub.findMany.mockResolvedValueOnce([
          { providerSubHash: "no-reports-old", formerUserId: "u1", deletedAt: daysAgo(366) },
          { providerSubHash: "no-reports-new", formerUserId: "u2", deletedAt: daysAgo(200) },
          { providerSubHash: "open-report", formerUserId: "u3", deletedAt: daysAgo(500) },
          { providerSubHash: "held-report", formerUserId: "u4", deletedAt: daysAgo(500) },
          { providerSubHash: "closed-long-ago", formerUserId: "u5", deletedAt: daysAgo(500) },
        ] as never);
        prisma.report.findMany.mockResolvedValueOnce([
          { resolvedAt: null, holdUntil: null, evidence: { subjectUserId: "u3" } },
          { resolvedAt: daysAgo(400), holdUntil: daysAgo(-30), evidence: { subjectUserId: "u4" } },
          { resolvedAt: daysAgo(370), holdUntil: null, evidence: { subjectUserId: "u5" } },
        ] as never);
        prisma.deletedProviderSub.deleteMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 2 });

        await expect(reconciler().purgeExpiredTombstones()).resolves.toEqual({ purged: 2, sanctionedKept: 3 });

        const [args] = prisma.deletedProviderSub.deleteMany.mock.calls[1];
        const purged = (args?.where?.OR as { providerSubHash: string }[]).map((row) => row.providerSubHash);
        expect(purged).toEqual(["no-reports-old", "closed-long-ago"]);
      });
    });
  });

  describe("resolveByProviderSub (wired UsersService)", () => {
    // HTTP integration stubs JwtAuthGuard, so resurrection is asserted through
    // the real UsersService resolved from the Nest container with mocked Prisma.

    it("JIT-provisions a first-time providerSub", async () => {
      const provisioned = buildUserWithoutDetails();
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.deletedProviderSub.findUnique.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue(provisioned);

      const result = await usersService.resolveByProviderSub(TEST_PROVIDER_SUB);

      expect(result).toEqual(provisioned);
      expect(prisma.user.create).toHaveBeenCalledWith({
        data: { providerSub: TEST_PROVIDER_SUB },
        include: userWithDetailsInclude,
      });
    });

    it("rejects a tombstoned providerSub so a lingering token cannot resurrect the account", async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.deletedProviderSub.findUnique.mockResolvedValue({
        providerSubHash: hashProviderSub(TEST_PROVIDER_SUB),
        formerUserId: TEST_USER_ID,
        deletedAt: TEST_NOW,
        suspendedAt: null,
      });

      await expect(usersService.resolveByProviderSub(TEST_PROVIDER_SUB)).rejects.toMatchObject({
        status: 401,
        response: { code: "ACCOUNT_DELETED" },
      });
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it("returns a mid-deletion user that still has a database row, for the guard to refuse", async () => {
      const deleting = buildUserWithDetails({ deletionStartedAt: new Date("2026-06-10T12:01:00.000Z") });
      prisma.user.findUnique.mockResolvedValue(deleting);

      await expect(usersService.resolveByProviderSub(TEST_PROVIDER_SUB)).resolves.toEqual(deleting);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    describe("signing in again after deleting a sanctioned account", () => {
      const suspendedAt = new Date("2026-06-01T09:00:00.000Z");
      const bannedAt = new Date("2026-05-20T09:00:00.000Z");
      const newUserId = "55555555-5555-5555-5555-555555555555";
      const afterDeletion = TEST_NOW.getTime() / 1000 + 600;
      const providerSubHash = hashProviderSub(TEST_PROVIDER_SUB);
      const sanctionedTombstone = (overrides: Record<string, unknown>) =>
        ({
          providerSubHash,
          formerUserId: TEST_USER_ID,
          deletedAt: TEST_NOW,
          suspendedAt: null,
          bans: [],
          ...overrides,
        }) as never;

      beforeEach(() => {
        prisma.user.findUnique.mockResolvedValue(null);
      });

      it("creates the new account already suspended, and moves the suspension off the tombstone", async () => {
        prisma.deletedProviderSub.findUnique.mockResolvedValue(sanctionedTombstone({ suspendedAt }));
        prisma.deletedProviderSub.updateMany.mockResolvedValue({ count: 1 });
        prisma.user.create.mockResolvedValue(buildUserWithoutDetails({ id: newUserId, suspendedAt }));

        const user = await usersService.resolveByProviderSub(TEST_PROVIDER_SUB, afterDeletion);

        // JwtStrategy turns this into `suspended`, so every route but reading
        // and deleting the account answers 403 ACCOUNT_SUSPENDED.
        expect(user.suspendedAt).toEqual(suspendedAt);
        expect(prisma.user.create).toHaveBeenCalledWith({
          data: { providerSub: TEST_PROVIDER_SUB, suspendedAt },
          include: userWithDetailsInclude,
        });
        expect(prisma.deletedProviderSub.updateMany).toHaveBeenCalledWith({
          where: { providerSubHash, suspendedAt: { not: null } },
          data: { suspendedAt: null },
        });
      });

      it("re-creates the event bans of events that still exist for the new account", async () => {
        prisma.deletedProviderSub.findUnique.mockResolvedValue(
          sanctionedTombstone({ bans: [{ eventId: TEST_EVENT_ID, bannedAt }] }),
        );
        prisma.user.create.mockResolvedValue(buildUserWithoutDetails({ id: newUserId }));

        await usersService.resolveByProviderSub(TEST_PROVIDER_SUB, afterDeletion);

        expect(prisma.eventBan.createMany).toHaveBeenCalledWith({
          data: [{ eventId: TEST_EVENT_ID, userId: newUserId, createdAt: bannedAt }],
          skipDuplicates: true,
        });
        expect(prisma.carriedBan.deleteMany).toHaveBeenCalledWith({ where: { providerSubHash } });
      });
    });

    it("rejects a token issued inside the 300-second clock-skew margin after the deletion", async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.deletedProviderSub.findUnique.mockResolvedValue({
        providerSubHash: hashProviderSub(TEST_PROVIDER_SUB),
        formerUserId: TEST_USER_ID,
        deletedAt: TEST_NOW,
        suspendedAt: null,
        bans: [],
      } as never);
      const twoMinutesAfter = TEST_NOW.getTime() / 1000 + 120;

      await expect(usersService.resolveByProviderSub(TEST_PROVIDER_SUB, twoMinutesAfter)).rejects.toMatchObject({
        status: 401,
        response: { code: "ACCOUNT_DELETED" },
      });
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it("still resolves an active user after an unrelated providerSub was tombstoned", async () => {
      const active = buildUserWithDetails();
      prisma.user.findUnique.mockResolvedValue(active);
      const issuedAfterCreate = Math.ceil(active.createdAt.getTime() / 1000) + 1;

      const result = await usersService.resolveByProviderSub(TEST_PROVIDER_SUB, issuedAfterCreate);

      expect(result).toEqual(active);
      expect(prisma.deletedProviderSub.findUnique).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
    });
  });

  describe("POST /users/me/password-change-ticket", () => {
    const path = `${USERS_BASE_PATH}/me/password-change-ticket`;

    it("returns 200 with the Auth0 ticket URL for a database identity", async () => {
      auth0Management.createPasswordChangeTicket.mockResolvedValue({
        ticketUrl: "https://auth0.example/u/reset-verify?ticket=abc",
      });

      const response = await request(httpServer).post(path).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<{ ticketUrl: string }>;
      expect(body.data).toEqual({ ticketUrl: "https://auth0.example/u/reset-verify?ticket=abc" });
      expect(auth0Management.createPasswordChangeTicket).toHaveBeenCalledWith(TEST_PROVIDER_SUB);
    });

    it("returns 403 for a social identity without calling Auth0", async () => {
      const response = await request(httpServer).post(path).set(authHeader(TEST_APPLE_ACCESS_TOKEN)).expect(403);

      const body = response.body as ErrorResponse;
      expect(body.message).toEqual(expect.any(String));
      expect(auth0Management.createPasswordChangeTicket).not.toHaveBeenCalled();
    });

    it("returns 401 without a bearer token", async () => {
      await request(httpServer).post(path).expect(401);
      expect(auth0Management.createPasswordChangeTicket).not.toHaveBeenCalled();
    });

    it("returns 500 when Auth0 ticket minting fails", async () => {
      auth0Management.createPasswordChangeTicket.mockRejectedValue(new InternalServerErrorException("ticket failed"));

      await request(httpServer).post(path).set(authHeader()).expect(500);
    });

    it("returns 503 without naming Auth0 when Auth0 does not answer", async () => {
      auth0Management.createPasswordChangeTicket.mockRejectedValue(
        new ServiceUnavailableException("Auth0 did not answer"),
      );

      const response = await request(httpServer).post(path).set(authHeader()).expect(503);

      expectApiError(response.body, "INTERNAL_ERROR");
    });
  });
});
