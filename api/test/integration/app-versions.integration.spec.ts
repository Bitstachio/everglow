import { INestApplication } from "@nestjs/common";
import { Server } from "http";
import { DeepMockProxy } from "jest-mock-extended";
import { PrismaClient } from "generated/prisma/client";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import request from "supertest";
import { createTestApp } from "./helpers/create-test-app";

const PATH = `/${API_GLOBAL_PREFIX}/app/minimum-versions`;
const APP_STORE = "https://apps.apple.com/app/id1234567890";

describe("AppVersionsController (integration)", () => {
  let app: INestApplication;
  let prisma: DeepMockProxy<PrismaClient>;

  afterEach(async () => {
    delete process.env.IOS_MINIMUM_VERSION;
    delete process.env.IOS_STORE_URL;
    await app.close();
  });

  const start = async () => {
    ({ app, prisma } = await createTestApp());
  };
  const get = () => request(app.getHttpServer() as Server).get(PATH);

  it("answers without a sign-in, a cache or the database that there is no limit", async () => {
    await start();

    const response = await get().expect(200).expect("Cache-Control", "no-store");

    expect(response.body).toEqual({
      data: { ios: null, android: null },
      meta: { timestamp: expect.any(String) as string, path: PATH },
    });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it("answers the limit that is set, with the link to the new version", async () => {
    process.env.IOS_MINIMUM_VERSION = "1.2.0";
    process.env.IOS_STORE_URL = APP_STORE;
    await start();

    const response = await get().expect(200);

    expect(response.body).toMatchObject({
      data: { ios: { minimumVersion: "1.2.0", storeUrl: APP_STORE }, android: null },
    });
  });
});
