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
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import {
  S3_BULK_DELETE_KEYS,
  S3_BULK_REQUEST_TIMEOUT_MS,
  S3_CONNECT_TIMEOUT_MS,
  S3_REQUEST_TIMEOUT_MS,
  S3_STREAM_TIMEOUT_MS,
} from "./s3.timeouts";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Injectable, InternalServerErrorException, OnApplicationShutdown } from "@nestjs/common";
import { backgroundWorkDone } from "src/common/shutdown/background-work";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import { DownloadUrlSigner } from "./download-url-signer";
import { DEFAULT_PRESIGNED_URL_TTL_SECONDS, MAX_DELETE_OBJECTS_BATCH_SIZE, S3_SERVICE_ERRORS } from "./s3.constants";

export interface PutObjectInput {
  key: string;
  body: Buffer | Uint8Array | string;
  contentType?: string;
}

export interface PresignedUploadInput {
  key: string;
  contentType?: string;
  /** Exact body size the URL accepts; any other Content-Length is rejected by S3. */
  contentLength?: number;
  expiresInSeconds?: number;
}

export interface PresignedDownloadInput {
  key: string;
  expiresInSeconds?: number;
}

export type HeadObjectResult =
  | {
      exists: true;
      contentType?: string;
      sizeBytes?: number;
      lastModified?: Date;
      /** Set when the object was stored with a `Content-Encoding`, which S3 repeats to whoever opens it. */
      contentEncoding?: string;
    }
  | { exists: false };

export interface S3ObjectSummary {
  key: string;
  sizeBytes?: number;
  lastModified?: Date;
}

export interface ListObjectsResult {
  objects: S3ObjectSummary[];
  /** Present when the listing is truncated; pass it back to fetch the next page. */
  nextContinuationToken?: string;
}

export interface ObjectStream {
  body: Readable;
  contentType?: string;
  contentLength?: number;
}

export interface DeleteObjectsResult {
  /** Keys S3 reported as deleted (a key that did not exist counts as deleted). */
  deleted: string[];
  /** Keys S3 refused to delete, with the error it gave for each. */
  failed: { key: string; code?: string; message?: string }[];
}

// Request headers a presigned PUT binds the client to. The S3 presigner marks
// content-type unsignable by default, so a URL minted for image/jpeg would
// accept a body of any type; naming it here puts it in X-Amz-SignedHeaders and
// S3 then rejects a PUT whose Content-Type differs from what was signed.
// content-length is signed as soon as ContentLength is set on the command and
// is listed for the same clarity. if-none-match carries `*`, an S3 conditional
// write: the key can be written once, so bytes confirmed (and hashed) at
// confirm can't be replaced by a second PUT while the URL is still valid.
const PRESIGNED_UPLOAD_SIGNED_HEADERS = new Set(["content-type", "content-length", "if-none-match"]);

/** The `If-None-Match` value every presigned PUT is signed with: write only if no object is at the key. */
export const PRESIGNED_UPLOAD_IF_NONE_MATCH = "*";

/**
 * When a URL presigned for `expiresInSeconds` stops being accepted. Computed
 * before signing so the client never sees a time later than the real cutoff.
 */
export const presignedUrlExpiresAt = (expiresInSeconds: number, now = Date.now()): Date =>
  new Date(now + expiresInSeconds * 1000);

/** The object to copy doesn't exist, so trying again can't help. Any other failed copy may still work later. */
export class S3SourceGoneError extends InternalServerErrorException {
  constructor(sourceKey: string) {
    super(S3_SERVICE_ERRORS.COPY_FAILED(sourceKey));
  }
}

@Injectable()
export class S3Service implements OnApplicationShutdown {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly downloadUrls: DownloadUrlSigner;

  constructor(
    configService: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(this.constructor.name);

    const region = configService.getOrThrow<string>("aws.region");
    const bucket = configService.get<string>("aws.s3Bucket");
    if (!bucket) throw new Error(S3_SERVICE_ERRORS.BUCKET_NOT_CONFIGURED());
    this.bucket = bucket;

    this.client = new S3Client({
      region,
      credentials: {
        accessKeyId: configService.getOrThrow<string>("aws.accessKeyId"),
        secretAccessKey: configService.getOrThrow<string>("aws.secretAccessKey"),
      },
      requestHandler: {
        connectionTimeout: S3_CONNECT_TIMEOUT_MS,
        requestTimeout: S3_REQUEST_TIMEOUT_MS,
        throwOnRequestTimeout: true,
      },
    });
    this.downloadUrls = new DownloadUrlSigner(this.client, bucket);
  }

  async onApplicationShutdown(): Promise<void> {
    await backgroundWorkDone();
    this.client.destroy();
  }

  getBucket(): string {
    return this.bucket;
  }

  async putObject({ key, body, contentType }: PutObjectInput): Promise<void> {
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
        }),
      );
    } catch (error) {
      this.logger.error({ err: error as Error, key }, "s3 putObject failed");
      throw new InternalServerErrorException(S3_SERVICE_ERRORS.PUT_FAILED(key));
    }
  }

  /**
   * Copies an object inside the bucket and returns the copy's SHA-256, which S3
   * computes while copying (hex; null if S3 didn't return one). Throws when the
   * copy fails, S3SourceGoneError when S3 says there is nothing at the source
   * key; nothing is deleted either way.
   */
  async copyObject(sourceKey: string, destinationKey: string): Promise<{ sha256: string | null }> {
    try {
      const response = await this.client.send(
        new CopyObjectCommand({
          Bucket: this.bucket,
          CopySource: `${this.bucket}/${encodeURIComponent(sourceKey).replace(/%2F/g, "/")}`,
          Key: destinationKey,
          ChecksumAlgorithm: "SHA256",
        }),
        { requestTimeout: S3_BULK_REQUEST_TIMEOUT_MS },
      );
      const checksum = response.CopyObjectResult?.ChecksumSHA256;
      return { sha256: checksum ? Buffer.from(checksum, "base64").toString("hex") : null };
    } catch (error) {
      this.logger.error({ err: error as Error, sourceKey, destinationKey }, "s3 copyObject failed");
      // Unlike headObject's NotFound, never a missing bucket.
      if (error instanceof NoSuchKey) throw new S3SourceGoneError(sourceKey);
      throw new InternalServerErrorException(S3_SERVICE_ERRORS.COPY_FAILED(sourceKey));
    }
  }

  /**
   * Hex SHA-256 of an object's bytes, streamed once through the hash and never
   * held in memory. `timeoutMs` bounds the whole read. Throws when the object
   * can't be read in time; callers decide whether that blocks them.
   */
  async sha256OfObject(key: string, { timeoutMs }: { timeoutMs: number }): Promise<string> {
    try {
      const response = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(timeoutMs),
      });
      if (!(response.Body instanceof Readable)) throw new Error("GetObject returned no readable body");
      const hash = createHash("sha256");
      for await (const chunk of response.Body) hash.update(chunk as Buffer);
      return hash.digest("hex");
    } catch (error) {
      this.logger.error({ err: error as Error, key }, "s3 sha256OfObject failed");
      throw new InternalServerErrorException(S3_SERVICE_ERRORS.HASH_FAILED(key));
    }
  }

  async deleteObject(key: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (error) {
      this.logger.error({ err: error as Error, key }, "s3 deleteObject failed");
      throw new InternalServerErrorException(S3_SERVICE_ERRORS.DELETE_FAILED(key));
    }
  }

  /**
   * Deletes many keys with as few requests as S3 allows (1000 per call).
   * S3 reports per-key failures inside a successful response, so those come
   * back in `failed` rather than as a throw; only a request that fails as a
   * whole throws, in which case none of that request's keys were attempted.
   */
  async deleteObjects(keys: string[]): Promise<DeleteObjectsResult> {
    const result: DeleteObjectsResult = { deleted: [], failed: [] };

    for (let start = 0; start < keys.length; start += MAX_DELETE_OBJECTS_BATCH_SIZE) {
      const batch = keys.slice(start, start + MAX_DELETE_OBJECTS_BATCH_SIZE);
      try {
        const response = await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            // Quiet: the response lists only the keys that failed.
            Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
          }),
          { requestTimeout: batch.length > S3_BULK_DELETE_KEYS ? S3_BULK_REQUEST_TIMEOUT_MS : S3_REQUEST_TIMEOUT_MS },
        );
        const errors = (response.Errors ?? []).flatMap((error) =>
          error.Key ? [{ key: error.Key, code: error.Code, message: error.Message }] : [],
        );
        const failedKeys = new Set(errors.map((error) => error.key));
        result.failed.push(...errors);
        result.deleted.push(...batch.filter((key) => !failedKeys.has(key)));
      } catch (error) {
        this.logger.error({ err: error as Error, count: batch.length }, "s3 deleteObjects failed");
        throw new InternalServerErrorException(S3_SERVICE_ERRORS.DELETE_BATCH_FAILED(batch.length));
      }
    }

    return result;
  }

  async headObject(key: string): Promise<HeadObjectResult> {
    try {
      const response = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return {
        exists: true,
        contentType: response.ContentType,
        sizeBytes: response.ContentLength,
        lastModified: response.LastModified,
        ...(response.ContentEncoding && { contentEncoding: response.ContentEncoding }),
      };
    } catch (error) {
      if (error instanceof NotFound) return { exists: false };
      this.logger.error({ err: error as Error, key }, "s3 headObject failed");
      throw new InternalServerErrorException(S3_SERVICE_ERRORS.HEAD_FAILED(key));
    }
  }

  /**
   * Opens an object for reading through the API, for the few reads that must
   * be attributable to a person rather than handed out as a URL (moderators
   * reviewing evidence). Null when the object does not exist. The stream fails
   * if it has not ended within `S3_STREAM_TIMEOUT_MS`.
   */
  async getObjectStream(key: string): Promise<ObjectStream | null> {
    try {
      const response = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(S3_STREAM_TIMEOUT_MS),
      });
      if (!(response.Body instanceof Readable)) throw new Error("S3 returned a body that isn't a Node stream");
      return { body: response.Body, contentType: response.ContentType, contentLength: response.ContentLength };
    } catch (error) {
      if (error instanceof NoSuchKey) return null;
      this.logger.error({ err: error as Error, key }, "s3 getObject failed");
      throw new InternalServerErrorException(S3_SERVICE_ERRORS.GET_FAILED(key));
    }
  }

  /**
   * One page (up to 1000 keys, in key order) of the objects under `prefix`.
   * Callers paginate with the returned continuation token.
   */
  async listObjects(prefix: string, continuationToken?: string): Promise<ListObjectsResult> {
    try {
      const response = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: continuationToken }),
      );
      const objects = (response.Contents ?? []).flatMap((object): S3ObjectSummary[] =>
        object.Key ? [{ key: object.Key, sizeBytes: object.Size, lastModified: object.LastModified }] : [],
      );
      return { objects, nextContinuationToken: response.IsTruncated ? response.NextContinuationToken : undefined };
    } catch (error) {
      this.logger.error({ err: error as Error, prefix }, "s3 listObjects failed");
      throw new InternalServerErrorException(S3_SERVICE_ERRORS.LIST_FAILED(prefix));
    }
  }

  /**
   * A PUT URL tied to one key, and to the declared content type and length
   * when given: S3 refuses a body whose Content-Type or Content-Length differs
   * from what was signed, so the caller's validation of those values holds all
   * the way to the bucket. The client must also send `If-None-Match: *`: S3
   * writes the key only if it holds no object yet and answers any later PUT
   * with 412, so what was confirmed stays what is stored (docs/uploads.md).
   */
  async getPresignedUploadUrl({
    key,
    contentType,
    contentLength,
    expiresInSeconds = DEFAULT_PRESIGNED_URL_TTL_SECONDS,
  }: PresignedUploadInput): Promise<string> {
    try {
      return await getSignedUrl(
        this.client,
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          ContentType: contentType,
          ContentLength: contentLength,
          IfNoneMatch: PRESIGNED_UPLOAD_IF_NONE_MATCH,
        }),
        { expiresIn: expiresInSeconds, signableHeaders: PRESIGNED_UPLOAD_SIGNED_HEADERS },
      );
    } catch (error) {
      this.logger.error({ err: error as Error, key }, "s3 getPresignedUploadUrl failed");
      throw new InternalServerErrorException(S3_SERVICE_ERRORS.PRESIGN_FAILED(key));
    }
  }

  async getPresignedDownloadUrl({
    key,
    expiresInSeconds = DEFAULT_PRESIGNED_URL_TTL_SECONDS,
  }: PresignedDownloadInput): Promise<string> {
    try {
      return await this.downloadUrls.sign(key, expiresInSeconds);
    } catch (error) {
      this.logger.error({ err: error as Error, key }, "s3 getPresignedDownloadUrl failed");
      throw new InternalServerErrorException(S3_SERVICE_ERRORS.PRESIGN_FAILED(key));
    }
  }
}
