import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "generated/prisma/client";
import { Server } from "http";
import { DeepMockProxy, mockReset } from "jest-mock-extended";
import { BAD_REQUEST_CODE } from "src/common/errors/http.errors";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import request from "supertest";
import { TEST_TARGET_USER_ID, authHeader } from "./helpers/auth.fixtures";
import { createTestApp } from "./helpers/create-test-app";
import { expectApiError } from "./helpers/expect-api-error";
import { asModerator } from "./helpers/moderation.fixtures";
import { TEST_NOW, buildUserWithDetails } from "./helpers/users.fixtures";

// Who may ask is in test/db/access-matrix; what a search finds is in the lookup suites of test/db.
describe("Platform lookups (integration)", () => {
  let app: INestApplication;
  let prisma: DeepMockProxy<PrismaClient>;
  let httpServer: Server;

  const get = (path: string, query: Record<string, string> = {}) =>
    request(httpServer).get(`/${API_GLOBAL_PREFIX}/admin/${path}`).query(query).set(authHeader());

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    httpServer = app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    mockReset(prisma);
    asModerator(prisma);
  });

  describe("GET /admin/users", () => {
    it("answers with exactly the contract, and nothing else of the account", async () => {
      prisma.user.findMany.mockResolvedValue([buildUserWithDetails({ id: TEST_TARGET_USER_ID })] as never);
      (prisma.eventAccess.groupBy as jest.Mock).mockResolvedValue([
        { userId: TEST_TARGET_USER_ID, _count: { _all: 4 } },
      ]);
      (prisma.report.groupBy as jest.Mock).mockResolvedValue([
        { reportedUserId: TEST_TARGET_USER_ID, _count: { _all: 3 } },
      ]);

      const response = await get("users", { q: "jane", status: "ACTIVE" }).expect(200);

      expect((response.body as { data: unknown }).data).toEqual({
        items: [
          {
            id: TEST_TARGET_USER_ID,
            name: "Jane Doe",
            username: "jane.doe",
            createdAt: TEST_NOW.toISOString(),
            suspendedAt: null,
            deletionStartedAt: null,
            eventCount: 4,
            reportsReceivedCount: 3,
          },
        ],
        nextCursor: null,
      });
    });

    it.each([
      ["a blank search", { q: " " }],
      ["a control character", { q: "a\u0000" }],
      ["a search longer than any username or id", { q: "a".repeat(51) }],
      ["an unknown status", { status: "BANNED" }],
      ["a page over the limit", { limit: "101" }],
    ])("refuses %s with 400, before it looks", async (_what, query) => {
      const response = await get("users", query as Record<string, string>).expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });
  });
});
