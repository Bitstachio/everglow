import assert from "node:assert/strict";
import { test } from "node:test";
import type { S3Client } from "@aws-sdk/client-s3";
import type { SendMessageBatchCommand, SQSClient } from "@aws-sdk/client-sqs";
import type { Context, SQSEvent } from "aws-lambda";
import { findOriginalsWithoutCopies, queueOriginals } from "./backfill.js";
import { createHandler } from "./index.js";
import { derivedKeysForOriginal } from "./keys.js";
import { createLogger } from "./logging.js";

/** A bucket that lists two names a page and answers nothing else. */
const bucketOf = (keys: string[]): Pick<S3Client, "send"> => ({
  send: (async (command: { input: { Prefix: string; ContinuationToken?: string }; constructor: { name: string } }) => {
    assert.equal(command.constructor.name, "ListObjectsV2Command");
    const matching = keys.filter((key) => key.startsWith(command.input.Prefix));
    const start = Number(command.input.ContinuationToken ?? 0);
    return {
      Contents: matching.slice(start, start + 2).map((Key) => ({ Key })),
      NextContinuationToken: start + 2 < matching.length ? String(start + 2) : undefined,
    };
  }) as never,
});

const queueOf = (answer: object = {}) => {
  const batches: { MessageBody?: string }[][] = [];
  const send = async (command: SendMessageBatchCommand) => {
    batches.push(command.input.Entries!);
    return answer;
  };
  return { batches, sqs: { send: send as never } as Pick<SQSClient, "send"> };
};

void test("finds the photos that miss a copy, without reading any", async () => {
  const done = derivedKeysForOriginal("photos/event/done");
  const half = derivedKeysForOriginal("photos/event/half");
  const found = await findOriginalsWithoutCopies(
    bucketOf(["photos/event/done", "photos/event/half", "photos/event/new", done.thumb, done.large, half.thumb]),
    "bucket",
  );
  assert.deepEqual(found, { originals: 3, missing: ["photos/event/half", "photos/event/new"] });
});

void test("queues ten photos at a time", async () => {
  const { batches, sqs } = queueOf();
  await queueOriginals(
    sqs,
    "queue",
    "bucket",
    Array.from({ length: 23 }, (_, index) => `photos/event/${index}`),
  );
  assert.deepEqual(
    batches.map((batch) => batch.length),
    [10, 10, 3],
  );
});

void test("the worker reads a queued photo like a new upload", async () => {
  const { batches, sqs } = queueOf();
  await queueOriginals(sqs, "queue", "bucket", ["photos/event/a photo+1"]);
  const asked: unknown[] = [];
  const s3 = {
    send: (async (command: { input: unknown }) => {
      asked.push(command.input);
      throw Object.assign(new Error("stop here"), { $metadata: { httpStatusCode: 503 } });
    }) as never,
  };
  const event = { Records: [{ messageId: "1", body: batches[0]![0]!.MessageBody }] } as SQSEvent;
  await createHandler(s3, createLogger({ NODE_ENV: "test" }))(event, {} as Context, () => undefined);
  assert.deepEqual(asked, [{ Bucket: "bucket", Key: "photos/event/a photo+1" }]);
});

void test("says so when the queue refuses a photo", async () => {
  const { sqs } = queueOf({ Failed: [{ Id: "0" }] });
  await assert.rejects(queueOriginals(sqs, "queue", "bucket", ["photos/event/1"]), /refused 1 messages/);
});
