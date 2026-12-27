import { INestApplication, Logger } from "@nestjs/common";
import { Server } from "http";
import { DeepMockProxy } from "jest-mock-extended";
import { PrismaClient } from "generated/prisma/client";
import { resolveApiErrorMessage } from "src/common/errors/api-error-codes";
import { INTERNAL_ERROR_CODE } from "src/common/errors/http.errors";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import request from "supertest";
import { createTestApp } from "./helpers/create-test-app";

const PATH = `/${API_GLOBAL_PREFIX}/health/database`;

describe("HealthController (integration)", () => {
  let app: INestApplication;
  let prisma: DeepMockProxy<PrismaClient>;

  // A new app each time, so no answer is left over from the test before.
  beforeEach(async () => {
    ({ app, prisma } = await createTestApp());
  });

  afterEach(async () => {
    await app.close();
  });

  const get = (path: string) => request(app.getHttpServer() as Server).get(path);
  const meta = { timestamp: expect.any(String) as string, path: PATH };

  it("answers 200 without a sign-in while the database answers", async () => {
    prisma.$queryRaw.mockResolvedValue([]);

    const response = await get(PATH).expect(200);

    expect(response.body).toEqual({ data: "OK", meta });
  });

  it("answers 503 when the database doesn't, says nothing about why, and logs no unhandled error", async () => {
    prisma.$queryRaw.mockRejectedValue(new Error("Can't reach database server at db.example.com"));
    const errorSpy = jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

    const response = await get(PATH).expect(503);

    expect(response.body).toEqual({
      message: resolveApiErrorMessage(INTERNAL_ERROR_CODE),
      code: INTERNAL_ERROR_CODE,
      meta,
    });
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("keeps the host's own health check at 200 while the database is down", async () => {
    prisma.$queryRaw.mockRejectedValue(new Error("down"));

    await get(PATH).expect(503);
    await get(`/${API_GLOBAL_PREFIX}`).expect(200);
  });
});
