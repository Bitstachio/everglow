import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { before, test, type TestContext } from "node:test";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { Context, SQSEvent } from "aws-lambda";
import sharp from "sharp";
import { createHandler } from "./index.js";
import { createLogger } from "./logging.js";
import { derivedKeysForOriginal } from "./keys.js";

const s3 = new S3Client({});
const handler = createHandler(s3, createLogger({ NODE_ENV: "test" }));

const key = "photos/event/photo";
const derived = Object.values(derivedKeysForOriginal(key));
const missing = Object.assign(new Error("missing"), {
  $metadata: { httpStatusCode: 404 },
});
const denied = Object.assign(new Error("denied"), {
  $metadata: { httpStatusCode: 403 },
});
const event = (name = "ObjectCreated:Put", objectKey = key, id = "message"): SQSEvent => ({
  Records: [
    {
      messageId: id,
      body: JSON.stringify({
        Records: [
          {
            eventName: name,
            s3: { bucket: { name: "test-bucket" }, object: { key: objectKey } },
          },
        ],
      }),
    },
  ] as SQSEvent["Records"],
});
type NotificationRecord = { eventName: string; key?: string };
/** One SQS message whose S3 notification carries every record, in order. */
const multiRecordEvent = (records: NotificationRecord[], id = "message"): SQSEvent => ({
  Records: [
    {
      messageId: id,
      body: JSON.stringify({
        Records: records.map(({ eventName, key: objectKey }) => ({
          eventName,
          s3: { bucket: { name: "test-bucket" }, object: objectKey === undefined ? {} : { key: objectKey } },
        })),
      }),
    },
  ] as SQSEvent["Records"],
});
const run = (input: SQSEvent) => handler(input, {} as never, () => undefined);
/** Run through a production-level logger and return the parsed log lines. */
const runLogged = async (input: SQSEvent) => {
  const lines: string[] = [];
  const logger = createLogger({ NODE_ENV: "production" }, { write: (line) => void lines.push(line) });
  const result = await createHandler(s3, logger)(input, { awsRequestId: "invocation" } as Context, () => undefined);
  return { result, raw: lines.join(""), logs: lines.map((line) => JSON.parse(line) as Record<string, unknown>) };
};
// Its header is whole, the last of its pixels are not, as when an upload broke off.
const heic = readFileSync(path.join(__dirname, "fixtures", "iphone-portrait.heic"));
const brokenHeic = heic.subarray(0, heic.length * 0.9);
let input: Buffer;
before(async () => {
  input = await sharp({
    create: { width: 24, height: 16, channels: 3, background: "red" },
  })
    .jpeg()
    .toBuffer();
});

void test("logs a failed message once with correlation fields and without its raw payload", async () => {
  const lines: string[] = [];
  const logger = createLogger(
    { NODE_ENV: "production" },
    {
      write: (line) => {
        lines.push(line);
      },
    },
  );
  const input = event();
  input.Records[0]!.body = '{"token":"credential-value","email":"private@example.com",';
  const result = await createHandler(s3, logger)(input, { awsRequestId: "invocation" } as Context, () => undefined);
  assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: "message" }] });
  assert.equal(lines.length, 1);
  const line = JSON.parse(lines[0]!) as Record<string, unknown>;
  assert.equal(line.event, "photo.derivatives.failed");
  assert.equal(line.awsRequestId, "invocation");
  assert.equal(line.messageId, "message");
  assert.equal(line.errorType, "SyntaxError");
  assert.ok(!lines[0]!.includes("credential-value"));
  assert.ok(!lines[0]!.includes("private@example.com"));
});

void test("an undecodable HEIC is logged once with its object and acknowledged without writes", async (t) => {
  const calls: string[] = [];
  t.mock.method(s3, "send", async (command: GetObjectCommand) => {
    calls.push(command.constructor.name);
    return { ContentLength: brokenHeic.byteLength, Body: { transformToByteArray: async () => brokenHeic } };
  });
  const { result, logs } = await runLogged(event());
  assert.deepEqual(result, { batchItemFailures: [] });
  assert.deepEqual(calls, ["GetObjectCommand"]);
  assert.equal(logs.length, 1);
  const [line] = logs;
  assert.equal(line!.level, 40);
  assert.equal(line!.event, "photo.derivatives.undecodable");
  assert.equal(line!.awsRequestId, "invocation");
  assert.equal(line!.messageId, "message");
  assert.equal(line!.bucket, "test-bucket");
  assert.equal(line!.key, key);
  assert.equal(line!.reason, "corrupt");
  assert.match(line!.errorMessage as string, /^heif: /);
  assert.doesNotMatch(line!.errorMessage as string, /bad seek/);
});

void test("an empty original is acknowledged as undecodable", async (t) => {
  t.mock.method(s3, "send", async () => ({ ContentLength: 0, Body: Buffer.alloc(0) }));
  const { result, logs } = await runLogged(event());
  assert.deepEqual(result, { batchItemFailures: [] });
  assert.equal(logs.length, 1);
  assert.equal(logs[0]!.reason, "empty");
});

void test("a transient S3 failure retries and logs its object, type and status but not the SDK message", async (t) => {
  t.mock.method(s3, "send", async (command: GetObjectCommand) => {
    if (command.input.Key === key) {
      throw Object.assign(new Error("Please reduce your request rate. RequestId: secret-request-id"), {
        name: "SlowDown",
        $metadata: { httpStatusCode: 503 },
      });
    }
    return { ContentLength: brokenHeic.byteLength, Body: brokenHeic };
  });
  // The second message is undecodable: the batch retries only the transient one.
  const input = event();
  input.Records.push(...event("ObjectCreated:Put", "photos/event/heic", "heic").Records);
  const { result, logs, raw } = await runLogged(input);
  assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: "message" }] });
  const failed = logs.filter((line) => line.event === "photo.derivatives.failed");
  assert.equal(failed.length, 1);
  assert.equal(failed[0]!.level, 50);
  assert.equal(failed[0]!.bucket, "test-bucket");
  assert.equal(failed[0]!.key, key);
  assert.equal(failed[0]!.errorType, "SlowDown");
  assert.equal(failed[0]!.httpStatusCode, 503);
  assert.equal(failed[0]!.errorMessage, undefined);
  assert.ok(!raw.includes("secret-request-id"));
  assert.deepEqual(
    logs.filter((line) => line.event === "photo.derivatives.undecodable").map((line) => line.key),
    ["photos/event/heic"],
  );
});

void test("a worker-written transient failure logs its message", async (t) => {
  t.mock.method(s3, "send", async () => ({ ContentLength: 10, Body: undefined }));
  const { result, logs } = await runLogged(event());
  assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: "message" }] });
  assert.equal(logs[0]!.errorType, "PhotoProcessingError");
  assert.equal(logs[0]!.errorMessage, "S3 GetObject returned no body");
});

void test("writes both renditions and checks the original after both writes settle", async (t) => {
  const calls: string[] = [];
  t.mock.method(s3, "send", async (command: GetObjectCommand | PutObjectCommand | HeadObjectCommand) => {
    calls.push(command.constructor.name);
    if (command instanceof GetObjectCommand) return { Body: { transformToByteArray: async () => input } };
    if (command instanceof PutObjectCommand) {
      assert.ok(derived.includes(command.input.Key!));
      const metadata = await sharp(command.input.Body as Buffer).metadata();
      assert.equal(metadata.format, command.input.ContentType === "image/webp" ? "webp" : "jpeg");
    }
    return {};
  });
  assert.deepEqual(await run(event()), { batchItemFailures: [] });
  assert.deepEqual(calls, ["GetObjectCommand", "PutObjectCommand", "PutObjectCommand", "HeadObjectCommand"]);
});

for (const name of ["ObjectRemoved:Delete", "ObjectCreated:Put"]) {
  void test(`${name}: a missing original cleans both derivatives without retry`, async (t) => {
    const deleted: string[] = [];
    t.mock.method(s3, "send", async (command: GetObjectCommand | HeadObjectCommand | DeleteObjectCommand) => {
      if (command instanceof DeleteObjectCommand) {
        deleted.push(command.input.Key!);
        return {};
      }
      throw missing;
    });
    assert.deepEqual(await run(event(name)), { batchItemFailures: [] });
    assert.deepEqual(deleted.sort(), [...derived].sort());
  });
}

void test("deletion during a partial write waits for the other write then removes both copies", async (t) => {
  const calls: string[] = [];
  t.mock.method(
    s3,
    "send",
    async (command: GetObjectCommand | PutObjectCommand | HeadObjectCommand | DeleteObjectCommand) => {
      if (command instanceof GetObjectCommand) return { Body: input };
      if (command instanceof PutObjectCommand) {
        if (command.input.Key === derived[0]) throw new Error("put failed");
        await new Promise((resolve) => setTimeout(resolve, 10));
        calls.push("write settled");
        return {};
      }
      if (command instanceof HeadObjectCommand) {
        calls.push("check");
        throw missing;
      }
      calls.push(command.input.Key!);
      return {};
    },
  );
  assert.deepEqual(await run(event()), { batchItemFailures: [] });
  assert.deepEqual(calls, ["write settled", "check", ...derived]);
});

void test("a stale removal leaves a re-uploaded original's derivatives intact", async (t) => {
  const send = t.mock.method(s3, "send", async (command: HeadObjectCommand) => {
    assert.ok(command instanceof HeadObjectCommand);
    return {};
  });
  assert.deepEqual(await run(event("ObjectRemoved:Delete")), {
    batchItemFailures: [],
  });
  assert.equal(send.mock.callCount(), 1);
});

for (const name of ["ObjectCreated:Put", "ObjectRemoved:Delete"]) {
  void test(`${name}: access denied retries and never deletes copies`, async (t) => {
    t.mock.method(s3, "send", async (command: GetObjectCommand | HeadObjectCommand) => {
      assert.ok(!(command instanceof DeleteObjectCommand));
      throw denied;
    });
    assert.deepEqual(await run(event(name)), {
      batchItemFailures: [{ itemIdentifier: "message" }],
    });
  });
}

void test("partial cleanup failure retries only its message and continues the batch", async (t) => {
  t.mock.method(s3, "send", async (command: HeadObjectCommand | DeleteObjectCommand) => {
    if (command instanceof HeadObjectCommand) throw missing;
    if (command.input.Key === derived[0]) throw denied;
    return {};
  });
  const input = event("ObjectRemoved:Delete");
  input.Records.push(...event("ObjectCreated:Put", "derived/photos/ignored/thumb.webp", "ignored").Records);
  assert.deepEqual(await run(input), {
    batchItemFailures: [{ itemIdentifier: "message" }],
  });
});

void test("a failed write retries when the original still exists", async (t) => {
  t.mock.method(s3, "send", async (command: GetObjectCommand | PutObjectCommand | HeadObjectCommand) => {
    if (command instanceof GetObjectCommand) return { Body: input };
    if (command instanceof PutObjectCommand) throw denied;
    return {};
  });
  assert.deepEqual(await run(event()), {
    batchItemFailures: [{ itemIdentifier: "message" }],
  });
});

void test("decodes URL-encoded S3 keys and ignores setup notifications", async (t) => {
  const keys: string[] = [];
  t.mock.method(s3, "send", async (command: HeadObjectCommand) => {
    keys.push(command.input.Key!);
    return {};
  });
  const input = event("ObjectRemoved:Delete", "photos/user/event/a+b%2Bc");
  input.Records.push({
    messageId: "setup",
    body: JSON.stringify({ Event: "s3:TestEvent" }),
  } as SQSEvent["Records"][number]);
  assert.deepEqual(await run(input), { batchItemFailures: [] });
  assert.deepEqual(keys, ["photos/user/event/a b+c"]);
});

void test("ignores ObjectRestore and ObjectTagging notifications under photos/ without calling S3", async (t) => {
  const send = t.mock.method(s3, "send", async () => ({}));
  const input = multiRecordEvent([
    { eventName: "ObjectRestore:Completed", key },
    { eventName: "ObjectRestore:Post", key },
    { eventName: "ObjectTagging:Put", key },
    { eventName: "ObjectTagging:Delete", key },
  ]);
  assert.deepEqual(await run(input), { batchItemFailures: [] });
  assert.equal(send.mock.callCount(), 0);
});

void test("retries a message whose record has no s3 object key and logs only the error type", async (t) => {
  const send = t.mock.method(s3, "send", async () => ({}));
  const { result, logs } = await runLogged(multiRecordEvent([{ eventName: "ObjectCreated:Put" }]));
  assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: "message" }] });
  assert.equal(send.mock.callCount(), 0);
  assert.equal(logs.length, 1);
  const [line] = logs;
  assert.equal(line!.event, "photo.derivatives.failed");
  assert.equal(line!.errorType, "TypeError");
  assert.equal(line!.errorMessage, undefined);
  assert.equal(line!.bucket, undefined);
  assert.equal(line!.key, undefined);
});

void test("retries the whole message when its second record fails after the first succeeded", async (t) => {
  const calls: string[] = [];
  t.mock.method(s3, "send", async (command: HeadObjectCommand | GetObjectCommand) => {
    calls.push(`${command.constructor.name} ${command.input.Key}`);
    if (command instanceof GetObjectCommand) throw denied;
    return {};
  });
  const input = multiRecordEvent([
    { eventName: "ObjectRemoved:Delete", key: "photos/event/first" },
    { eventName: "ObjectCreated:Put", key: "photos/event/second" },
  ]);
  const { result, logs } = await runLogged(input);
  assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: "message" }] });
  assert.deepEqual(calls, ["HeadObjectCommand photos/event/first", "GetObjectCommand photos/event/second"]);
  assert.equal(logs.length, 1);
  assert.equal(logs[0]!.key, "photos/event/second");
  assert.equal(logs[0]!.httpStatusCode, 403);
});

void test("processes every record of a multi-record message in order", async (t) => {
  const keys: string[] = [];
  let calls = 0;
  t.mock.method(s3, "send", async (command: HeadObjectCommand) => {
    assert.ok(command instanceof HeadObjectCommand);
    // Earlier calls finish later: a concurrent loop would record them out of order.
    await new Promise((resolve) => setTimeout(resolve, 3 * (3 - calls++)));
    keys.push(command.input.Key!);
    return {};
  });
  const input = multiRecordEvent([
    { eventName: "ObjectRemoved:Delete", key: "photos/event/one" },
    { eventName: "ObjectRemoved:Delete", key: "photos/event/two" },
    { eventName: "ObjectRemoved:DeleteMarkerCreated", key: "photos/event/three" },
  ]);
  assert.deepEqual(await run(input), { batchItemFailures: [] });
  assert.deepEqual(keys, ["photos/event/one", "photos/event/two", "photos/event/three"]);
});

// Current behavior, not a bug: S3 always percent-encodes keys, so a malformed
// escape only comes from a hand-made message. decodeURIComponent throws outside
// the per-record handling, so the message retries until the dead-letter queue
// and its alarm, instead of being acknowledged.
void test("retries a message whose key has invalid percent-encoding instead of acknowledging it", async (t) => {
  const send = t.mock.method(s3, "send", async () => ({}));
  const { result, logs } = await runLogged(event("ObjectCreated:Put", "photos/event/%E0%A4%A"));
  assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: "message" }] });
  assert.equal(send.mock.callCount(), 0);
  assert.equal(logs.length, 1);
  assert.equal(logs[0]!.event, "photo.derivatives.failed");
  assert.equal(logs[0]!.errorType, "URIError");
});

void test("returns an empty batchItemFailures for an empty SQS batch", async (t) => {
  const send = t.mock.method(s3, "send", async () => ({}));
  const { result, logs } = await runLogged({ Records: [] });
  assert.deepEqual(result, { batchItemFailures: [] });
  assert.equal(send.mock.callCount(), 0);
  assert.deepEqual(logs, []);
});

void test("logs the undecodable reason and key but never the decoder's raw bytes", async (t) => {
  const marker = "private-pixel-bytes";
  const jpeg = await sharp({
    create: {
      width: 64,
      height: 64,
      channels: 3,
      background: "black",
      noise: { type: "gaussian", mean: 128, sigma: 40 },
    },
  })
    .withExifMerge({ IFD0: { Artist: marker } })
    .jpeg()
    .toBuffer();
  // The EXIF block is near the start, so the truncated body still carries the marker.
  const truncated = jpeg.subarray(0, jpeg.length / 2);
  assert.ok(truncated.includes(marker));
  t.mock.method(s3, "send", async () => ({ ContentLength: truncated.byteLength, Body: truncated }));
  const { result, logs, raw } = await runLogged(event());
  assert.deepEqual(result, { batchItemFailures: [] });
  assert.equal(logs.length, 1);
  assert.equal(logs[0]!.event, "photo.derivatives.undecodable");
  assert.equal(logs[0]!.reason, "corrupt");
  assert.equal(logs[0]!.key, key);
  assert.ok(!raw.includes(marker));
  assert.ok(!raw.includes(truncated.subarray(0, 64).toString("base64")));
  assert.match(logs[0]!.errorMessage as string, /^[\x20-\x7e]+$/);
});

void test("removes both derivatives when the original is already gone on GetObject", async (t) => {
  const calls: string[] = [];
  t.mock.method(s3, "send", async (command: GetObjectCommand | DeleteObjectCommand) => {
    calls.push(`${command.constructor.name} ${command.input.Key}`);
    if (command instanceof GetObjectCommand) throw missing;
    return {};
  });
  const { result, logs } = await runLogged(event());
  assert.deepEqual(result, { batchItemFailures: [] });
  // No HEAD and no writes: the GetObject 404 alone means the original is gone.
  assert.deepEqual(calls, [
    `GetObjectCommand ${key}`,
    ...derived.map((derivedKey) => `DeleteObjectCommand ${derivedKey}`),
  ]);
  assert.deepEqual(
    logs.map((line) => [line.event, line.key]),
    [["photo.derivatives.removed", key]],
  );
});

void test("retries when a removal of derivatives for a purged original fails", async (t) => {
  const deleted: string[] = [];
  t.mock.method(s3, "send", async (command: GetObjectCommand | DeleteObjectCommand) => {
    if (command instanceof GetObjectCommand) throw missing;
    if (command.input.Key === derived[1]) throw denied;
    deleted.push(command.input.Key!);
    return {};
  });
  const { result, logs } = await runLogged(event());
  assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: "message" }] });
  assert.deepEqual(deleted, [derived[0]]);
  assert.equal(logs.length, 1);
  assert.equal(logs[0]!.event, "photo.derivatives.failed");
  assert.equal(logs[0]!.httpStatusCode, 403);
});

void test("retries when a non-empty object decodes to zero bytes", async (t) => {
  const calls: string[] = [];
  t.mock.method(s3, "send", async (command: GetObjectCommand) => {
    calls.push(command.constructor.name);
    return { ContentLength: 10, Body: { transformToByteArray: async () => new Uint8Array(0) } };
  });
  const { result, logs } = await runLogged(event());
  assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: "message" }] });
  assert.deepEqual(calls, ["GetObjectCommand"]);
  assert.equal(logs[0]!.errorType, "PhotoProcessingError");
  assert.equal(logs[0]!.errorMessage, "S3 GetObject decoded to 0 bytes");
});

void test("accepts an S3 body delivered as a Uint8Array", async (t) => {
  const body = new Uint8Array(input);
  assert.ok(!Buffer.isBuffer(body));
  const written: string[] = [];
  t.mock.method(s3, "send", async (command: GetObjectCommand | PutObjectCommand | HeadObjectCommand) => {
    if (command instanceof GetObjectCommand) return { ContentLength: body.byteLength, Body: body };
    if (command instanceof PutObjectCommand) written.push(command.input.Key!);
    return {};
  });
  assert.deepEqual(await run(event()), { batchItemFailures: [] });
  assert.deepEqual(written.sort(), [...derived].sort());
});

void test("retries with an unsupported body type error when the S3 body is a number", async (t) => {
  t.mock.method(s3, "send", async () => ({ ContentLength: 10, Body: 42 }));
  const { result, logs } = await runLogged(event());
  assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: "message" }] });
  assert.equal(logs[0]!.errorType, "PhotoProcessingError");
  assert.equal(logs[0]!.errorMessage, "Unsupported S3 body type");
});

/** Answer GetObject with the test photo and HEAD with "still there"; collect each PUT. */
const mockSuccessfulRender = (t: TestContext) => {
  const puts: PutObjectCommand["input"][] = [];
  t.mock.method(s3, "send", async (command: GetObjectCommand | PutObjectCommand | HeadObjectCommand) => {
    if (command instanceof GetObjectCommand) return { ContentLength: input.byteLength, Body: input };
    if (command instanceof PutObjectCommand) puts.push(command.input);
    return {};
  });
  return puts;
};

void test("writes the thumb as image/webp and the large rendition as image/jpeg", async (t) => {
  const puts = mockSuccessfulRender(t);
  const { thumb, large } = derivedKeysForOriginal(key);
  assert.deepEqual(await run(event()), { batchItemFailures: [] });
  const byKey = new Map(puts.map((put) => [put.Key, put]));
  assert.equal(byKey.size, 2);
  assert.equal(byKey.get(thumb)!.ContentType, "image/webp");
  assert.equal((await sharp(byKey.get(thumb)!.Body as Buffer).metadata()).format, "webp");
  assert.equal(byKey.get(large)!.ContentType, "image/jpeg");
  assert.equal((await sharp(byKey.get(large)!.Body as Buffer).metadata()).format, "jpeg");
});

void test("processing the same notification twice writes the same two keys with identical bytes", async (t) => {
  const puts = mockSuccessfulRender(t);
  assert.deepEqual(await run(event()), { batchItemFailures: [] });
  assert.deepEqual(await run(event()), { batchItemFailures: [] });
  assert.equal(puts.length, 4);
  const written = (attempt: PutObjectCommand["input"][]) =>
    Object.fromEntries(attempt.map((put) => [put.Key!, put.Body as Buffer]));
  const first = written(puts.slice(0, 2));
  assert.deepEqual(Object.keys(first).sort(), [...derived].sort());
  assert.deepEqual(written(puts.slice(2)), first);
});

void test("acknowledges a zero-byte folder marker at photos/ without writes", async (t) => {
  const calls: string[] = [];
  t.mock.method(s3, "send", async (command: GetObjectCommand) => {
    calls.push(`${command.constructor.name} ${command.input.Key}`);
    return { ContentLength: 0, Body: Buffer.alloc(0) };
  });
  const { result, logs } = await runLogged(event("ObjectCreated:Put", "photos/"));
  assert.deepEqual(result, { batchItemFailures: [] });
  assert.deepEqual(calls, ["GetObjectCommand photos/"]);
  assert.equal(logs.length, 1);
  assert.equal(logs[0]!.event, "photo.derivatives.undecodable");
  assert.equal(logs[0]!.reason, "empty");
});
