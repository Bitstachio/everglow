import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "generated/prisma/client";
import { Server } from "http";
import { DeepMockProxy, mockReset } from "jest-mock-extended";
import { Readable } from "node:stream";
import { pictureVersionOf } from "src/moderation/platform/profile-pictures";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import request from "supertest";
import { TEST_TARGET_USER_ID, authHeader } from "./helpers/auth.fixtures";
import { createTestApp } from "./helpers/create-test-app";
import { expectApiError } from "./helpers/expect-api-error";
import { asModerator } from "./helpers/moderation.fixtures";

// Who may ask is in test/db/access-matrix; who steps back from it, and what stays, in test/db/account-picture.
describe("An account's picture (integration)", () => {
  const key = `avatars/${TEST_TARGET_USER_ID}/p`;
  const version = pictureVersionOf(key)!;
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  let app: INestApplication;
  let prisma: DeepMockProxy<PrismaClient>;
  const s3Service = { getObjectStream: jest.fn(), deleteObjects: jest.fn() };
  let httpServer: Server;

  const ask = (method: "get" | "delete", query = `?pictureVersion=${version}`, userId: string = TEST_TARGET_USER_ID) =>
    request(httpServer)[method](`/${API_GLOBAL_PREFIX}/admin/users/${userId}/picture${query}`).set(authHeader());

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp((builder) => builder.overrideProvider(S3Service).useValue(s3Service)));
    httpServer = app.getHttpServer() as Server;
  });

  afterAll(() => app.close());

  beforeEach(() => {
    mockReset(prisma);
    asModerator(prisma);
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
    prisma.report.findMany.mockResolvedValue([]);
    prisma.reportEvidence.findMany.mockResolvedValue([]);
    prisma.reportFormerOrganizer.findMany.mockResolvedValue([]);
    prisma.adminAuditEntry.findFirst.mockResolvedValue(null);
    // The guard's own read of the caller comes first.
    const moderator = prisma.user.findUnique.getMockImplementation()!;
    prisma.user.findUnique.mockImplementation(((args: { where: { id?: string } }) =>
      args.where.id === TEST_TARGET_USER_ID
        ? Promise.resolve({ details: { avatarS3Key: key } })
        : moderator(args as never)) as never);
    s3Service.getObjectStream.mockReset();
    s3Service.getObjectStream.mockResolvedValue({
      body: Readable.from([bytes]),
      contentType: "image/jpeg",
      contentLength: bytes.length,
    });
    s3Service.deleteObjects.mockReset();
    s3Service.deleteObjects.mockImplementation((keys: string[]) => Promise.resolve({ deleted: keys, failed: [] }));
  });

  it("is streamed to a moderator, uncached and with no URL to forward", async () => {
    const response = await ask("get").buffer(true).expect(200);

    expect(response.headers).toMatchObject({
      "content-type": "image/jpeg",
      "cache-control": "no-store",
      "content-length": String(bytes.length),
      "x-content-type-options": "nosniff",
    });
    expect(response.body).toEqual(bytes);
  });

  it("goes with a 204 and no body", async () => {
    const response = await ask("delete").expect(204);

    expect(response.text).toBe("");
    expect(prisma.userDetails.update).toHaveBeenCalledTimes(1);
  });

  it.each(["get", "delete"] as const)("answers 409 to a %s about another picture than it is now", async (method) => {
    const response = await ask(method, `?pictureVersion=${pictureVersionOf("another")}`).expect(409);

    expectApiError(response.body, "CHANGED_SINCE_SHOWN");
    expect((response.body as { lastChange: unknown }).lastChange).toBeNull();
  });

  it.each(
    (["get", "delete"] as const).flatMap((method) =>
      ["", "?pictureVersion=", "?pictureVersion=a%00b"].map((query) => [method, query] as const),
    ),
  )("answers 400 to a %s that ends in '%s'", async (method, query) => {
    await ask(method, query).expect(400);
  });

  it("answers 400 to an id that isn't a UUID", async () => {
    await ask("get", undefined, "not-a-uuid").expect(400);
  });
});
