import { INestApplication } from "@nestjs/common";
import { PlatformRole, PrismaClient } from "generated/prisma/client";
import { Server } from "http";
import { DeepMockProxy, mockReset } from "jest-mock-extended";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import request from "supertest";
import { TEST_DELETING_ACCESS_TOKEN, TEST_SUSPENDED_ACCESS_TOKEN, authHeader } from "./helpers/auth.fixtures";
import { createTestApp } from "./helpers/create-test-app";
import { expectApiError } from "./helpers/expect-api-error";
import { TEST_USER_ID, buildUserWithDetails } from "./helpers/users.fixtures";

const PATH = `/${API_GLOBAL_PREFIX}/admin/me`;

// Which kind of token gets here is the JWT guard's to say: jwt-auth.guard.spec.ts and test/db/access-matrix.
describe("GET /admin/me (integration)", () => {
  let app: INestApplication;
  let prisma: DeepMockProxy<PrismaClient>;
  let httpServer: Server;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    httpServer = app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    mockReset(prisma);
  });

  it.each([PlatformRole.MODERATOR, PlatformRole.ADMIN])(
    "answers a platform %s with exactly the contract",
    async (role) => {
      const user = buildUserWithDetails();
      prisma.user.findUnique.mockResolvedValue({ ...user, platformRole: role } as never);

      const response = await request(httpServer).get(PATH).set(authHeader()).expect(200);

      // Nothing else of the account: no sign-in id, no dates.
      expect((response.body as { data: unknown }).data).toEqual({
        id: TEST_USER_ID,
        name: user.details?.name,
        username: user.details?.username,
        role,
      });
    },
  );

  it("answers null for the name and username of an account that isn't onboarded", async () => {
    prisma.user.findUnique.mockResolvedValue({
      ...buildUserWithDetails(),
      details: null,
      platformRole: PlatformRole.MODERATOR,
    } as never);

    const response = await request(httpServer).get(PATH).set(authHeader()).expect(200);

    expect((response.body as { data: unknown }).data).toEqual({
      id: TEST_USER_ID,
      name: null,
      username: null,
      role: "MODERATOR",
    });
  });

  it("answers 403 PLATFORM_MODERATOR_ONLY to an account with no role", async () => {
    prisma.user.findUnique.mockResolvedValue(buildUserWithDetails() as never);

    const response = await request(httpServer).get(PATH).set(authHeader()).expect(403);

    expectApiError(response.body, "PLATFORM_MODERATOR_ONLY");
  });

  it.each([
    ["no token", 401, "UNAUTHORIZED", {}],
    ["a suspended account", 403, "ACCOUNT_SUSPENDED", authHeader(TEST_SUSPENDED_ACCESS_TOKEN)],
    ["an account being deleted", 401, "ACCOUNT_DELETION_IN_PROGRESS", authHeader(TEST_DELETING_ACCESS_TOKEN)],
  ] as const)("refuses %s with %i %s before reading the role", async (_who, status, code, headers) => {
    const response = await request(httpServer).get(PATH).set(headers).expect(status);

    expectApiError(response.body, code);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
