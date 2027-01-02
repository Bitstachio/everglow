import { INestApplication } from "@nestjs/common";
import { PlatformRole, PrismaClient } from "generated/prisma/client";
import { Server } from "http";
import { DeepMockProxy, mockReset } from "jest-mock-extended";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import request from "supertest";
import { authHeader } from "./helpers/auth.fixtures";
import { createTestApp } from "./helpers/create-test-app";
import { expectApiError } from "./helpers/expect-api-error";
import { TEST_USER_ID } from "./helpers/users.fixtures";
import { signInAsStaff } from "./helpers/moderation.fixtures";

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
      signInAsStaff(prisma, role);

      const response = await request(httpServer).get(PATH).set(authHeader()).expect(200);

      // Nothing else of theirs: no sign-in id, no dates.
      expect((response.body as { data: unknown }).data).toEqual({
        id: TEST_USER_ID,
        name: "Test Staff",
        username: null,
        role,
      });
      // Whether they use the app doesn't matter, so it isn't asked.
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    },
  );

  it("answers 403 PLATFORM_MODERATOR_ONLY to anyone who isn't staff", async () => {
    prisma.staff.findFirst.mockResolvedValue(null);

    const response = await request(httpServer).get(PATH).set(authHeader()).expect(403);

    expectApiError(response.body, "PLATFORM_MODERATOR_ONLY");
  });

  it("refuses a request with no token before looking for staff", async () => {
    const response = await request(httpServer).get(PATH).expect(401);

    expectApiError(response.body, "UNAUTHORIZED");
    expect(prisma.staff.findFirst).not.toHaveBeenCalled();
  });
});
