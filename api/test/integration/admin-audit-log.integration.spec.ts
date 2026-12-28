import { INestApplication } from "@nestjs/common";
import { AdminAuditEntry, PrismaClient } from "generated/prisma/client";
import { Server } from "http";
import { DeepMockProxy, mockReset } from "jest-mock-extended";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import request from "supertest";
import { TEST_OTHER_USER_ID, authHeader } from "./helpers/auth.fixtures";
import { createTestApp } from "./helpers/create-test-app";
import { TEST_EVENT_ID } from "./helpers/events.fixtures";
import { expectApiError } from "./helpers/expect-api-error";
import { TEST_REPORT_ID, asModerator } from "./helpers/moderation.fixtures";
import { TEST_NOW, TEST_USER_ID, buildUserWithDetails } from "./helpers/users.fixtures";

const PATH = `/${API_GLOBAL_PREFIX}/admin/audit-log`;
const ENTRY_ID = "eeeeeeee-1111-4222-8333-eeeeeeeeeeee";

const entry: AdminAuditEntry = {
  id: ENTRY_ID,
  createdAt: TEST_NOW,
  actorId: TEST_OTHER_USER_ID,
  action: "REPORT_HOLD_SET",
  reportId: TEST_REPORT_ID,
  eventId: TEST_EVENT_ID,
  targetUserId: null,
  ownCase: false,
  details: { holdUntil: "2027-12-01T00:00:00.000Z", holdReason: "LEGAL" },
};

// Which kind of token gets here is in test/db/access-matrix; what the filters find, in test/db/admin-audit.db.spec.ts.
describe("GET /admin/audit-log (integration)", () => {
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
    asModerator(prisma);
    prisma.reportEvidence.findMany.mockResolvedValue([]);
    prisma.adminAuditEntry.findMany.mockResolvedValue([]);
    prisma.user.findMany.mockResolvedValue([]);
    prisma.event.findMany.mockResolvedValue([]);
  });

  const get = (query = "") => request(httpServer).get(`${PATH}${query}`).set(authHeader());

  it("answers with exactly the contract", async () => {
    prisma.adminAuditEntry.findMany.mockResolvedValue([entry]);
    prisma.user.findMany.mockResolvedValue([
      { id: TEST_OTHER_USER_ID, details: { name: "Sam Reyes", username: "sam.reyes" } },
    ] as never);
    prisma.event.findMany.mockResolvedValue([{ id: TEST_EVENT_ID, title: "Book club" }] as never);

    const response = await get().expect(200);

    expect((response.body as { data: unknown }).data).toEqual({
      items: [
        {
          id: ENTRY_ID,
          createdAt: TEST_NOW.toISOString(),
          action: "REPORT_HOLD_SET",
          actor: { id: TEST_OTHER_USER_ID, name: "Sam Reyes", username: "sam.reyes" },
          report: { id: TEST_REPORT_ID, reason: null, targetType: null },
          event: { id: TEST_EVENT_ID, title: "Book club" },
          account: null,
          ownCase: false,
          details: { holdUntil: "2027-12-01T00:00:00.000Z", holdReason: "LEGAL" },
        },
      ],
      nextCursor: null,
    });
  });

  it.each([
    ["one action", "?action=EVENT_DELETED"],
    ["several actions", "?action=REPORT_HOLD_SET&action=REPORT_HOLD_RELEASED"],
    [
      "everything at once",
      `?actorId=${TEST_USER_ID}&createdAfter=2026-12-01T00:00:00Z&createdBefore=2026-12-31T00:00:00Z`,
    ],
  ])("takes %s as a filter", async (_what, query) => {
    await get(query).expect(200);
  });

  it.each([
    ["an action that doesn't exist", "?action=REPORT_SHREDDED"],
    ["a staff member who isn't an id", "?actorId=sam"],
    ["a day that doesn't exist", "?createdAfter=2026-02-30T00:00:00Z"],
    ["a date without a time", "?createdBefore=2026-12-01"],
    ["a cursor it never gave out", "?cursor=nope"],
    ["a page of more than 100", "?limit=101"],
  ])("answers 400 to %s, reading no entry", async (_what, query) => {
    await get(query).expect(400);

    expect(prisma.adminAuditEntry.findMany).not.toHaveBeenCalled();
  });

  it("answers 401 without a token and 403 to an account with no role", async () => {
    await request(httpServer).get(PATH).expect(401);
    prisma.user.findUnique.mockResolvedValue(buildUserWithDetails() as never);

    const response = await get().expect(403);

    expectApiError(response.body, "PLATFORM_MODERATOR_ONLY");
    expect(prisma.adminAuditEntry.findMany).not.toHaveBeenCalled();
  });

  // The log is read only: nothing under it answers to a write.
  it.each(["post", "put", "patch", "delete"] as const)("has no %s route", async (method) => {
    await request(httpServer)[method](PATH).set(authHeader()).expect(404);
    await request(httpServer)[method](`${PATH}/${ENTRY_ID}`).set(authHeader()).expect(404);
  });
});
