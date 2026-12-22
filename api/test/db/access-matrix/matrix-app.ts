import { INestApplication } from "@nestjs/common";
import { SchedulerRegistry } from "@nestjs/schedule";
import { Test } from "@nestjs/testing";
import { createSign, generateKeyPairSync } from "crypto";
import { Readable } from "stream";
import { App } from "supertest/types";
import { AppModule } from "src/app.module";
import { configureApp } from "src/app.setup";
import { Auth0ManagementService } from "src/sdk/auth0/auth0-management.service";
import { S3Service } from "src/sdk/aws/s3/s3.service";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const KEY_ID = "matrix-key";

/** What the suite's `jwks-rsa` mock answers: the one key `tokenFor` signs with. */
export const signingKeys = [{ kid: KEY_ID, getPublicKey: () => publicKey }];

const base64url = (value: object): string => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A real RS256 access token issued to `clientId`, so the JWT strategy and guard run as in production. */
export const tokenFor = (providerSub: string, clientId: string | undefined): string => {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = [
    base64url({ alg: "RS256", typ: "JWT", kid: KEY_ID }),
    base64url({
      sub: providerSub,
      iss: `https://${process.env.AUTH0_DOMAIN}/`,
      aud: process.env.AUTH0_AUDIENCE,
      azp: clientId,
      iat: now,
      exp: now + 3600,
    }),
  ].join(".");
  return `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(privateKey, "base64url")}`;
};

/** S3 with every object present: an image of `OBJECT_SIZE` bytes. URLs carry the key, so a test can read it back. */
export const OBJECT_SIZE = 1024;
const s3Fake = {
  getBucket: () => process.env.AWS_S3_BUCKET,
  putObject: () => Promise.resolve(),
  copyObject: () => Promise.resolve({ sha256: null }),
  sha256OfObject: (key: string) => Promise.resolve(Buffer.from(key).toString("hex").padEnd(64, "0").slice(-64)),
  deleteObject: () => Promise.resolve(),
  deleteObjects: (keys: string[]) => Promise.resolve({ deleted: keys, failed: [] }),
  headObject: () =>
    Promise.resolve({ exists: true, contentType: "image/jpeg", sizeBytes: OBJECT_SIZE, lastModified: new Date() }),
  getObjectStream: () =>
    Promise.resolve({ body: Readable.from([Buffer.from("image")]), contentType: "image/jpeg", contentLength: 5 }),
  listObjects: () => Promise.resolve({ objects: [], nextContinuationToken: undefined }),
  getPresignedUploadUrl: ({ key }: { key: string }) => Promise.resolve(`https://s3.test/put/${key}`),
  getPresignedDownloadUrl: ({ key }: { key: string }) => Promise.resolve(`https://s3.test/get/${key}`),
};

const auth0Fake = {
  checkAccess: () => Promise.resolve({ ok: true }),
  getIdentityProviderTokens: () => Promise.resolve([]),
  deleteUser: () => Promise.resolve(),
  createPasswordChangeTicket: () => Promise.resolve({ ticketUrl: "https://matrix.auth0.test/ticket" }),
};

/** The whole API on the test database; only S3 and Auth0's management API are fakes. */
export const bootMatrixApp = async (): Promise<INestApplication<App>> => {
  const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(S3Service)
    .useValue(s3Fake)
    .overrideProvider(Auth0ManagementService)
    .useValue(auth0Fake)
    .compile();
  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  configureApp(app);
  await app.init();
  // A run that crosses the hour must not fire the real jobs on the suite's rows.
  for (const job of app.get(SchedulerRegistry).getCronJobs().values()) await job.stop();
  return app;
};
