import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "generated/prisma/client";
import { Server } from "http";
import { DeepMockProxy, mockReset } from "jest-mock-extended";
import { encodeKeysetCursor } from "src/common/pagination/keyset-cursor";
import { BAD_REQUEST_CODE, NOT_FOUND_CODE } from "src/common/errors/http.errors";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import request from "supertest";
import { authHeader } from "./helpers/auth.fixtures";
import { createTestApp } from "./helpers/create-test-app";
import { createEventPayload, TEST_EVENT_ID } from "./helpers/events.fixtures";
import { expectApiError } from "./helpers/expect-api-error";
import { asModerator, NEVER_REPORTED, TEST_REPORT_ID } from "./helpers/moderation.fixtures";
import { TEST_PHOTO_ID } from "./helpers/photos.fixtures";
import { buildUserWithDetails, createUserDetailsPayload } from "./helpers/users.fixtures";

type Method = "post" | "patch" | "put";

const EVENT = `/events/${TEST_EVENT_ID}`;
const NUL = "\u0000";

/** What each route refuses before any service runs. One app, so every case goes through the real pipe. */
describe("Request input (integration)", () => {
  let app: INestApplication;
  let httpServer: Server;
  let prisma: DeepMockProxy<PrismaClient>;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    httpServer = app.getHttpServer() as Server;
  });

  beforeEach(() => {
    mockReset(prisma);
    prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
  });

  afterAll(async () => {
    await app.close();
  });

  const send = (method: Method, path: string, body: unknown) =>
    request(httpServer)
      [method](`/${API_GLOBAL_PREFIX}${path}`)
      .set(authHeader())
      .set("Content-Type", "application/json")
      .send(JSON.stringify(body));

  const expectRefused = async (method: Method, path: string, body: unknown) => {
    const response = await send(method, path, body);
    expect(response.status).toBe(400);
    expectApiError(response.body, BAD_REQUEST_CODE);
  };

  describe("types", () => {
    it.each(["true", "false", "yes", 1, {}])("does not take %j as accepting the terms", async (acceptedTerms) => {
      await expectRefused("post", "/users/me/onboarding", { ...createUserDetailsPayload(), acceptedTerms });

      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it.each<[Method, string, unknown]>([
      ["post", "/events", { ...createEventPayload(), title: { a: 1 } }],
      ["post", "/events", { ...createEventPayload(), galleryWindowDays: "14" }],
      ["patch", "/users/me", { name: 5 }],
      ["post", `${EVENT}/cover/upload-url`, { contentType: "image/jpeg", sizeBytes: "1024" }],
      ["post", `${EVENT}/photos/upload-urls`, { files: [{ contentType: "image/jpeg", sizeBytes: true }] }],
      ["patch", "/users/me", []],
    ])("%s %s refuses a wrong type: %j", expectRefused);

    it("still reads a page size from the query, which is always text", async () => {
      prisma.photo.findMany.mockResolvedValue([]);
      const path = `/${API_GLOBAL_PREFIX}${EVENT}/photos`;

      const refused = await request(httpServer).get(`${path}?limit=101`).set(authHeader());
      const accepted = await request(httpServer).get(`${path}?limit=50`).set(authHeader());

      expect(refused.status).toBe(400);
      expect(accepted.status).not.toBe(400);
    });
  });

  describe("text", () => {
    it.each<[Method, string, object]>([
      ["post", "/events", { ...createEventPayload(), title: `a${NUL}` }],
      ["post", "/events", { ...createEventPayload(), title: "   " }],
      ["post", "/events", { ...createEventPayload(), description: `a${NUL}` }],
      ["patch", EVENT, { title: "\u200b" }],
      ["patch", EVENT, { description: "a\u0001" }],
      ["patch", "/users/me", { name: "Sam \u202egro" }],
      ["post", "/users/me/onboarding", { ...createUserDetailsPayload(), name: `a${NUL}` }],
    ])("%s %s refuses text nobody can read: %j", expectRefused);

    it("refuses a control character in an authority's reference and in a platform edit", async () => {
      asModerator(prisma);

      await expectRefused("put", `/admin/reports/${TEST_REPORT_ID}/authority-report`, {
        reference: `a${NUL}`,
        shown: NEVER_REPORTED,
      });
      await expectRefused("patch", `/admin${EVENT}`, { title: `a${NUL}` });
    });

    it("refuses a control character in every staff search", async () => {
      asModerator(prisma);

      for (const path of ["reports?search", "users?q", "events?q"]) {
        const response = await request(httpServer).get(`/${API_GLOBAL_PREFIX}/admin/${path}=a%00b`).set(authHeader());

        expect(response.status).toBe(400);
        expectApiError(response.body, BAD_REQUEST_CODE);
      }
    });

    it("answers an invite with a control character as an unknown one, without a lookup", async () => {
      const response = await request(httpServer)
        .get(`/${API_GLOBAL_PREFIX}/events/invites/a%00b/preview`)
        .set(authHeader());

      expect(response.status).toBe(404);
      expectApiError(response.body, NOT_FOUND_CODE);
      expect(prisma.eventInvite.findUnique).not.toHaveBeenCalled();
    });
  });

  describe("dates", () => {
    it("refuses an event in the year 0", async () => {
      await expectRefused("post", "/events", { ...createEventPayload(), date: "0000-01-01" });
      await expectRefused("patch", EVENT, { date: "0000-01-01" });
    });

    it("refuses an authority report sent before Everglow existed", async () => {
      asModerator(prisma);

      await expectRefused("put", `/admin/reports/${TEST_REPORT_ID}/authority-report`, {
        reference: "R1",
        submittedAt: "0000-01-01T00:00:00Z",
        shown: NEVER_REPORTED,
      });
    });

    it.each(["9999-12-31T23:59:59-12:00", "0001-01-01T00:00:00%2B12:00"])(
      "refuses to list from or up to a time the database can't compare with (%s)",
      async (time) => {
        asModerator(prisma);

        for (const path of [`${EVENT}/photos`, "/admin/audit-log"]) {
          for (const bound of ["createdAfter", "createdBefore"]) {
            const response = await request(httpServer)
              .get(`/${API_GLOBAL_PREFIX}${path}?${bound}=${time}`)
              .set(authHeader());

            expect(response.status).toBe(400);
            expectApiError(response.body, BAD_REQUEST_CODE);
          }
        }
      },
    );

    it.each([-8.64e15, Date.UTC(-1, 0, 1), -1, 8.64e15])(
      "refuses a page cursor at a time no row has (%d)",
      async (time) => {
        asModerator(prisma);
        const cursor = encodeKeysetCursor({ createdAt: new Date(time), id: TEST_PHOTO_ID });

        const response = await request(httpServer)
          .get(`/${API_GLOBAL_PREFIX}/admin/reports?cursor=${cursor}`)
          .set(authHeader());

        expect(response.status).toBe(400);
        expectApiError(response.body, BAD_REQUEST_CODE);
      },
    );
  });

  it("refuses a body nested thousands of levels deep", async () => {
    const response = await request(httpServer)
      .post(`/${API_GLOBAL_PREFIX}/events`)
      .set(authHeader())
      .set("Content-Type", "application/json")
      .send(`{"title":${"[".repeat(45_000)}${"]".repeat(45_000)}}`);

    expect(response.status).toBe(400);
    expectApiError(response.body, BAD_REQUEST_CODE);
  });
});
