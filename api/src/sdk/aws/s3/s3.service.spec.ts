import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import * as presigner from "@aws-sdk/s3-request-presigner";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { InternalServerErrorException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test, TestingModule } from "@nestjs/testing";
import { PinoLogger } from "nestjs-pino";
import { DownloadUrlSigner } from "./download-url-signer";
import { DEFAULT_PRESIGNED_URL_TTL_SECONDS, MAX_DELETE_OBJECTS_BATCH_SIZE, S3_SERVICE_ERRORS } from "./s3.constants";
import { S3Service, presignedUrlExpiresAt } from "./s3.service";

jest.mock("@aws-sdk/s3-request-presigner");

describe("S3Service", () => {
  const bucket = "everglow-test";
  let service: S3Service;
  let sendSpy: jest.SpyInstance;
  let getSignedUrlMock: jest.MockedFunction<typeof presigner.getSignedUrl>;

  beforeEach(async () => {
    const configValues: Record<string, string | undefined> = {
      "aws.region": "us-east-1",
      "aws.s3Bucket": bucket,
      "aws.accessKeyId": "AKIA_TEST",
      "aws.secretAccessKey": "SECRET_TEST",
    };

    const configService = {
      get: jest.fn((key: string) => configValues[key]),
      getOrThrow: jest.fn((key: string) => {
        const value = configValues[key];
        if (value === undefined) throw new Error(`Missing ${key}`);
        return value;
      }),
    };

    const logger = {
      setContext: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        S3Service,
        { provide: ConfigService, useValue: configService },
        { provide: PinoLogger, useValue: logger },
      ],
    }).compile();

    service = module.get(S3Service);
    sendSpy = jest.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);
    getSignedUrlMock = presigner.getSignedUrl as jest.MockedFunction<typeof presigner.getSignedUrl>;
    getSignedUrlMock.mockReset();
  });

  afterEach(() => {
    sendSpy.mockRestore();
  });

  it("exposes the configured bucket name", () => {
    expect(service.getBucket()).toBe(bucket);
  });

  describe("configuration", () => {
    const buildConfigService = (overrides: Record<string, string | undefined>): ConfigService => {
      const values: Record<string, string | undefined> = {
        "aws.region": "us-east-1",
        "aws.s3Bucket": bucket,
        "aws.accessKeyId": "AKIA_TEST",
        "aws.secretAccessKey": "SECRET_TEST",
        ...overrides,
      };
      return {
        get: jest.fn((key: string) => values[key]),
        getOrThrow: jest.fn((key: string) => {
          const value = values[key];
          if (value === undefined) throw new Error(`Missing ${key}`);
          return value;
        }),
      } as unknown as ConfigService;
    };

    const buildLogger = (): PinoLogger =>
      ({
        setContext: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
        debug: jest.fn(),
      }) as unknown as PinoLogger;

    it("throws when the bucket is not configured", () => {
      expect(() => new S3Service(buildConfigService({ "aws.s3Bucket": undefined }), buildLogger())).toThrow(
        S3_SERVICE_ERRORS.BUCKET_NOT_CONFIGURED(),
      );
    });

    const clientOf = (s3: S3Service): S3Client => (s3 as unknown as { client: S3Client }).client;

    it("throws when only the secret key is configured", () => {
      expect(() => new S3Service(buildConfigService({ "aws.accessKeyId": undefined }), buildLogger())).toThrow(
        S3_SERVICE_ERRORS.CREDENTIALS_INCOMPLETE(),
      );
    });

    it("throws when only the access key is configured", () => {
      expect(() => new S3Service(buildConfigService({ "aws.secretAccessKey": undefined }), buildLogger())).toThrow(
        S3_SERVICE_ERRORS.CREDENTIALS_INCOMPLETE(),
      );
    });

    it("treats an empty key as unset", () => {
      expect(() => new S3Service(buildConfigService({ "aws.secretAccessKey": "" }), buildLogger())).toThrow(
        S3_SERVICE_ERRORS.CREDENTIALS_INCOMPLETE(),
      );
    });

    it("signs with the configured key when both halves are set", async () => {
      const s3 = new S3Service(buildConfigService({}), buildLogger());

      await expect(clientOf(s3).config.credentials()).resolves.toMatchObject({
        accessKeyId: "AKIA_TEST",
        secretAccessKey: "SECRET_TEST",
      });
    });

    describe("with no key configured", () => {
      const savedEnv = { ...process.env };

      afterEach(() => {
        process.env = { ...savedEnv };
      });

      it("uses the default AWS credential chain (the ECS task role on Copilot)", async () => {
        // The chain's first source is the environment, which resolves without a
        // network call; on ECS the next one, the container credentials, answers.
        process.env.AWS_ACCESS_KEY_ID = "AKIA_FROM_CHAIN";
        process.env.AWS_SECRET_ACCESS_KEY = "SECRET_FROM_CHAIN";

        const s3 = new S3Service(
          buildConfigService({ "aws.accessKeyId": undefined, "aws.secretAccessKey": undefined }),
          buildLogger(),
        );

        await expect(clientOf(s3).config.credentials()).resolves.toMatchObject({ accessKeyId: "AKIA_FROM_CHAIN" });
      });
    });
  });

  describe("putObject", () => {
    it("sends a PutObjectCommand with the configured bucket", async () => {
      await service.putObject({ key: "a/b.jpg", body: Buffer.from("x"), contentType: "image/jpeg" });

      expect(sendSpy).toHaveBeenCalledTimes(1);
      expect(sendSpy).toHaveBeenCalledWith(expect.any(PutObjectCommand));
    });

    it("wraps client errors in InternalServerErrorException", async () => {
      sendSpy.mockRejectedValueOnce(new Error("boom"));

      await expect(service.putObject({ key: "a/b.jpg", body: "x" })).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
    });
  });

  describe("copyObject", () => {
    it("copies inside the bucket, URL-encoding the source key but keeping its slashes", async () => {
      await service.copyObject("photos/a b/é+c.jpg", "evidence/copy.jpg");

      expect(sendSpy).toHaveBeenCalledTimes(1);
      const [command] = sendSpy.mock.calls[0] as [CopyObjectCommand];
      expect(command).toBeInstanceOf(CopyObjectCommand);
      expect(command.input).toEqual({
        Bucket: bucket,
        CopySource: `${bucket}/photos/a%20b/%C3%A9%2Bc.jpg`,
        Key: "evidence/copy.jpg",
        ChecksumAlgorithm: "SHA256",
      });
    });

    it("returns the copy's SHA-256 as hex from the base64 checksum S3 reports", async () => {
      const digest = createHash("sha256").update("bytes").digest();
      sendSpy.mockResolvedValueOnce({ CopyObjectResult: { ChecksumSHA256: digest.toString("base64") } } as never);

      await expect(service.copyObject("photos/a", "evidence/a")).resolves.toEqual({ sha256: digest.toString("hex") });
    });

    it("returns a null sha256 when S3 reports no checksum", async () => {
      sendSpy.mockResolvedValueOnce({ CopyObjectResult: {} } as never);

      await expect(service.copyObject("photos/a", "evidence/a")).resolves.toEqual({ sha256: null });
    });

    it("wraps a failed copy in InternalServerErrorException naming the source key", async () => {
      sendSpy.mockRejectedValue(new Error("boom"));

      await expect(service.copyObject("photos/a", "evidence/a")).rejects.toBeInstanceOf(InternalServerErrorException);
      await expect(service.copyObject("photos/a", "evidence/a")).rejects.toThrow(
        S3_SERVICE_ERRORS.COPY_FAILED("photos/a"),
      );
    });
  });

  describe("deleteObject", () => {
    it("sends a DeleteObjectCommand", async () => {
      await service.deleteObject("a/b.jpg");

      expect(sendSpy).toHaveBeenCalledWith(expect.any(DeleteObjectCommand));
    });

    it("wraps a failed deleteObject in InternalServerErrorException", async () => {
      sendSpy.mockRejectedValue(new Error("boom"));

      await expect(service.deleteObject("a/b.jpg")).rejects.toBeInstanceOf(InternalServerErrorException);
      await expect(service.deleteObject("a/b.jpg")).rejects.toThrow(S3_SERVICE_ERRORS.DELETE_FAILED("a/b.jpg"));
    });
  });

  describe("deleteObjects", () => {
    const keys = ["photos/a", "photos/b", "photos/c"];

    it("sends one quiet DeleteObjectsCommand for a small batch and reports every key deleted", async () => {
      sendSpy.mockResolvedValueOnce({} as never);

      const result = await service.deleteObjects(keys);

      expect(sendSpy).toHaveBeenCalledTimes(1);
      const [command] = sendSpy.mock.calls[0] as [DeleteObjectsCommand];
      expect(command).toBeInstanceOf(DeleteObjectsCommand);
      expect(command.input).toEqual({
        Bucket: bucket,
        Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
      });
      expect(result).toEqual({ deleted: keys, failed: [] });
    });

    it("returns the per-key errors S3 reports and counts the rest as deleted", async () => {
      sendSpy.mockResolvedValueOnce({
        Errors: [{ Key: "photos/b", Code: "AccessDenied", Message: "Access Denied" }, { Code: "NoKey" }],
      } as never);

      const result = await service.deleteObjects(keys);

      expect(result).toEqual({
        deleted: ["photos/a", "photos/c"],
        failed: [{ key: "photos/b", code: "AccessDenied", message: "Access Denied" }],
      });
    });

    it("splits more than 1000 keys across requests", async () => {
      const many = Array.from({ length: 2500 }, (_, index) => `photos/${index}`);
      sendSpy.mockResolvedValue({} as never);

      const result = await service.deleteObjects(many);

      expect(sendSpy).toHaveBeenCalledTimes(3);
      const sizes = sendSpy.mock.calls.map(
        ([command]) => (command as DeleteObjectsCommand).input.Delete?.Objects?.length,
      );
      expect(sizes).toEqual([1000, 1000, 500]);
      expect(result.deleted).toHaveLength(2500);
    });

    it("makes no request for an empty key list", async () => {
      await expect(service.deleteObjects([])).resolves.toEqual({ deleted: [], failed: [] });

      expect(sendSpy).not.toHaveBeenCalled();
    });

    it("wraps a failed request in InternalServerErrorException", async () => {
      sendSpy.mockRejectedValue(new Error("boom"));

      await expect(service.deleteObjects(keys)).rejects.toBeInstanceOf(InternalServerErrorException);
      await expect(service.deleteObjects(keys)).rejects.toThrow(S3_SERVICE_ERRORS.DELETE_BATCH_FAILED(3));
    });
  });

  describe("deleteObjects after a partial run", () => {
    it("throws on a failed second batch of deleteObjects after the first batch was deleted", async () => {
      const keys = Array.from({ length: MAX_DELETE_OBJECTS_BATCH_SIZE + 1 }, (_, index) => `photos/${index}`);
      sendSpy.mockResolvedValueOnce({} as never).mockRejectedValueOnce(new Error("boom"));

      await expect(service.deleteObjects(keys)).rejects.toThrow(S3_SERVICE_ERRORS.DELETE_BATCH_FAILED(1));

      expect(sendSpy).toHaveBeenCalledTimes(2);
      const sizes = sendSpy.mock.calls.map(
        ([command]) => (command as DeleteObjectsCommand).input.Delete?.Objects?.length,
      );
      expect(sizes).toEqual([MAX_DELETE_OBJECTS_BATCH_SIZE, 1]);
    });
  });

  describe("headObject", () => {
    it("returns metadata when the object exists", async () => {
      const lastModified = new Date("2026-09-01T00:00:00.000Z");
      sendSpy.mockResolvedValueOnce({
        ContentType: "image/jpeg",
        ContentLength: 1234,
        LastModified: lastModified,
      } as never);

      const result = await service.headObject("a/b.jpg");

      expect(sendSpy).toHaveBeenCalledWith(expect.any(HeadObjectCommand));
      expect(result).toEqual({ exists: true, contentType: "image/jpeg", sizeBytes: 1234, lastModified });
    });

    it("says when the object was stored with a content encoding", async () => {
      sendSpy.mockResolvedValueOnce({ ContentType: "image/jpeg", ContentLength: 9, ContentEncoding: "gzip" } as never);

      await expect(service.headObject("a/b.jpg")).resolves.toMatchObject({ exists: true, contentEncoding: "gzip" });
    });

    it("returns exists false when the object is missing", async () => {
      sendSpy.mockRejectedValueOnce(new NotFound({ $metadata: {}, message: "NotFound" }));

      await expect(service.headObject("a/missing.jpg")).resolves.toEqual({ exists: false });
    });

    it("wraps other client errors in InternalServerErrorException", async () => {
      sendSpy.mockRejectedValueOnce(new Error("boom"));

      await expect(service.headObject("a/b.jpg")).rejects.toBeInstanceOf(InternalServerErrorException);
    });
  });

  describe("getObjectStream", () => {
    it("opens the object as a stream with its type and length", async () => {
      const body = Readable.from([Buffer.from("jpeg")]);
      sendSpy.mockResolvedValueOnce({ Body: body, ContentType: "image/jpeg", ContentLength: 4 } as never);

      const result = await service.getObjectStream("evidence/r/a.jpg");

      expect(sendSpy).toHaveBeenCalledWith(expect.any(GetObjectCommand), {
        abortSignal: expect.any(AbortSignal) as AbortSignal,
      });
      expect(result).toEqual({ body, contentType: "image/jpeg", contentLength: 4 });
    });

    it("returns null when the object is missing", async () => {
      sendSpy.mockRejectedValueOnce(new NoSuchKey({ $metadata: {}, message: "NoSuchKey" }));

      await expect(service.getObjectStream("evidence/r/missing.jpg")).resolves.toBeNull();
    });

    it("wraps other client errors in InternalServerErrorException", async () => {
      sendSpy.mockRejectedValueOnce(new Error("boom"));

      await expect(service.getObjectStream("evidence/r/a.jpg")).rejects.toBeInstanceOf(InternalServerErrorException);
    });
  });

  describe("sha256OfObject", () => {
    it("streams the object through SHA-256 and returns the hex digest", async () => {
      const bytes = Buffer.from("the same bytes");
      sendSpy.mockResolvedValue({ Body: Readable.from([bytes.subarray(0, 4), bytes.subarray(4)]) } as never);

      await expect(service.sha256OfObject("photos/a/b/c", { timeoutMs: 1000 })).resolves.toBe(
        createHash("sha256").update(bytes).digest("hex"),
      );
      const [command, options] = sendSpy.mock.calls[0] as [GetObjectCommand, { abortSignal: AbortSignal }];
      expect(command).toBeInstanceOf(GetObjectCommand);
      expect(command.input).toEqual({ Bucket: bucket, Key: "photos/a/b/c" });
      expect(options.abortSignal).toBeInstanceOf(AbortSignal);
    });

    it("wraps a failed read in InternalServerErrorException", async () => {
      sendSpy.mockRejectedValue(new Error("timeout"));

      await expect(service.sha256OfObject("photos/a/b/c", { timeoutMs: 1000 })).rejects.toThrow(
        new InternalServerErrorException(S3_SERVICE_ERRORS.HASH_FAILED("photos/a/b/c")),
      );
    });

    it("fails when S3 returns no readable body", async () => {
      sendSpy.mockResolvedValue({ Body: undefined } as never);

      await expect(service.sha256OfObject("photos/a/b/c", { timeoutMs: 1000 })).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
    });
  });

  describe("listObjects", () => {
    const lastModified = new Date("2026-08-01T00:00:00.000Z");

    it("lists one page under the prefix and maps the entries", async () => {
      sendSpy.mockResolvedValueOnce({
        Contents: [
          { Key: "photos/a", Size: 10, LastModified: lastModified },
          { Key: "photos/b", Size: 20, LastModified: lastModified },
        ],
        IsTruncated: false,
      } as never);

      const result = await service.listObjects("photos/");

      expect(sendSpy).toHaveBeenCalledWith(expect.any(ListObjectsV2Command));
      expect(sendSpy).toHaveBeenCalledWith(
        expect.objectContaining({ input: { Bucket: bucket, Prefix: "photos/", ContinuationToken: undefined } }),
      );
      expect(result).toEqual({
        objects: [
          { key: "photos/a", sizeBytes: 10, lastModified },
          { key: "photos/b", sizeBytes: 20, lastModified },
        ],
        nextContinuationToken: undefined,
      });
    });

    it("passes the continuation token through and returns the next one while truncated", async () => {
      sendSpy.mockResolvedValueOnce({
        Contents: [{ Key: "photos/c", Size: 1, LastModified: lastModified }],
        IsTruncated: true,
        NextContinuationToken: "token-2",
      } as never);

      const result = await service.listObjects("photos/", "token-1");

      expect(sendSpy).toHaveBeenCalledWith(
        expect.objectContaining({ input: { Bucket: bucket, Prefix: "photos/", ContinuationToken: "token-1" } }),
      );
      expect(result.nextContinuationToken).toBe("token-2");
    });

    it("returns an empty page when the prefix has no objects", async () => {
      sendSpy.mockResolvedValueOnce({ IsTruncated: false } as never);

      await expect(service.listObjects("photos/")).resolves.toEqual({ objects: [], nextContinuationToken: undefined });
    });

    it("drops entries without a key", async () => {
      sendSpy.mockResolvedValueOnce({ Contents: [{ Size: 1 }, { Key: "photos/d" }] } as never);

      const result = await service.listObjects("photos/");

      expect(result.objects).toEqual([{ key: "photos/d", sizeBytes: undefined, lastModified: undefined }]);
    });

    it("wraps client errors in InternalServerErrorException", async () => {
      sendSpy.mockRejectedValue(new Error("boom"));

      await expect(service.listObjects("photos/")).rejects.toBeInstanceOf(InternalServerErrorException);
      await expect(service.listObjects("photos/")).rejects.toThrow(S3_SERVICE_ERRORS.LIST_FAILED("photos/"));
    });
  });

  describe("presigned URLs", () => {
    it("generates a presigned PUT URL bound to the declared type and length", async () => {
      getSignedUrlMock.mockResolvedValue("https://signed-put");

      const url = await service.getPresignedUploadUrl({
        key: "a/b.jpg",
        contentType: "image/jpeg",
        contentLength: 1024,
        expiresInSeconds: 60,
      });

      expect(url).toBe("https://signed-put");
      expect(getSignedUrlMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.any(PutObjectCommand),
        expect.objectContaining({
          expiresIn: 60,
          signableHeaders: new Set(["content-type", "content-length", "if-none-match"]),
        }),
      );
      const [, command] = getSignedUrlMock.mock.calls[0];
      expect((command as PutObjectCommand).input).toEqual({
        Bucket: bucket,
        Key: "a/b.jpg",
        ContentType: "image/jpeg",
        ContentLength: 1024,
        IfNoneMatch: "*",
      });
    });

    it("generates a presigned GET URL", async () => {
      const sign = jest.spyOn(DownloadUrlSigner.prototype, "sign").mockResolvedValue("https://signed-get");

      const url = await service.getPresignedDownloadUrl({ key: "a/b.jpg" });

      expect(url).toBe("https://signed-get");
      expect(sign).toHaveBeenCalledWith("a/b.jpg", DEFAULT_PRESIGNED_URL_TTL_SECONDS);
      sign.mockRestore();
    });

    it("wraps presigner errors in InternalServerErrorException", async () => {
      getSignedUrlMock.mockRejectedValue(new Error("nope"));

      await expect(service.getPresignedUploadUrl({ key: "a/b.jpg" })).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
      await expect(service.getPresignedDownloadUrl({ key: "a/b.jpg" })).rejects.toThrow(
        S3_SERVICE_ERRORS.PRESIGN_FAILED("a/b.jpg"),
      );
    });
  });
});

describe("presignedUrlExpiresAt", () => {
  it("is the signing moment plus the lifetime", () => {
    const now = Date.UTC(2026, 8, 23, 12, 0, 0);

    expect(presignedUrlExpiresAt(900, now)).toEqual(new Date("2026-09-23T12:15:00.000Z"));
  });

  it("defaults to the current time", () => {
    const before = Date.now();
    const expiresAt = presignedUrlExpiresAt(60).getTime();

    expect(expiresAt).toBeGreaterThanOrEqual(before + 60_000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 60_000);
  });
});
