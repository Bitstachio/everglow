import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { DownloadUrlSigner } from "./download-url-signer";

/**
 * Runs the real SDK (no network: signing is pure crypto). Every URL has to be
 * the one `getSignedUrl` makes at the same moment, also after an SDK update
 * that adds a parameter to it.
 */
describe("DownloadUrlSigner", () => {
  const now = new Date("2026-12-01T10:00:00.000Z");
  const credentials = { accessKeyId: "AKIA_TEST", secretAccessKey: "SECRET_TEST" };
  const clientWith = (config: object = {}) => new S3Client({ region: "us-east-1", credentials, ...config });
  const photoKey = "photos/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333";

  beforeEach(() => jest.useFakeTimers({ now }));
  afterEach(() => jest.useRealTimers());

  it.each<[string, S3Client, string, string]>([
    ["a photo", clientWith(), "everglow-test", photoKey],
    ["another region", clientWith({ region: "ca-central-1" }), "everglow-test", photoKey],
    ["a bucket name with a dot, which goes in the path", clientWith(), "photos.everglow-test", photoKey],
    [
      "a temporary key, whose session token is part of the URL",
      clientWith({ credentials: { ...credentials, sessionToken: "IQoJb3JpZ2luX2VjE+a/b==" } }),
      "everglow-test",
      photoKey,
    ],
    ["a key with characters that need escaping", clientWith(), "everglow-test", "a b/é+(1)'s*~.jpg"],
  ])("signs the URL getSignedUrl makes: %s", async (_, client, bucket, key) => {
    const signer = new DownloadUrlSigner(client, bucket);
    const expected = await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 600 });

    await expect(signer.sign(key, 600)).resolves.toBe(expected);
    await expect(signer.sign(key, 600)).resolves.toBe(expected);
  });

  it("goes through the client's middleware once, not once per URL", async () => {
    const client = clientWith();
    const stacks = jest.spyOn(client.middlewareStack, "clone");
    const signer = new DownloadUrlSigner(client, "everglow-test");

    const urls = await Promise.all(Array.from({ length: 100 }, (_, i) => signer.sign(`${photoKey}-${i}`, 900)));

    expect(new Set(urls).size).toBe(100);
    expect(stacks).toHaveBeenCalledTimes(1);
  });

  it("signs again once credentials are back", async () => {
    let available = false;
    const provider = () => (available ? Promise.resolve(credentials) : Promise.reject(new Error("no credentials")));
    const signer = new DownloadUrlSigner(clientWith({ credentials: provider }), "everglow-test");
    await expect(signer.sign(photoKey, 900)).rejects.toThrow("no credentials");

    available = true;

    await expect(signer.sign(photoKey, 900)).resolves.toContain(photoKey);
  });
});
