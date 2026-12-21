import { ListObjectsV2Command, type S3Client } from "@aws-sdk/client-s3";
import { SendMessageBatchCommand, type SQSClient } from "@aws-sdk/client-sqs";
import { DERIVED_KEY_PREFIX, derivedKeysForOriginal, PHOTO_KEY_PREFIX } from "./keys.js";

/** The most SQS takes in one request. */
const BATCH_SIZE = 10;

const listKeys = async (s3: Pick<S3Client, "send">, bucket: string, prefix: string): Promise<string[]> => {
  const keys: string[] = [];
  let next: string | undefined;
  do {
    const page = await s3.send(
      new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ...(next ? { ContinuationToken: next } : {}) }),
    );
    for (const { Key } of page.Contents ?? []) if (Key) keys.push(Key);
    next = page.NextContinuationToken;
  } while (next);
  return keys;
};

/**
 * Originals that miss their thumbnail or their screen-sized copy. Only names
 * are listed: people may not read photos (docs/photo-privacy.md), and this
 * runs as a person.
 */
export const findOriginalsWithoutCopies = async (s3: Pick<S3Client, "send">, bucket: string) => {
  const originals = await listKeys(s3, bucket, PHOTO_KEY_PREFIX);
  const copies = new Set(await listKeys(s3, bucket, `${DERIVED_KEY_PREFIX}${PHOTO_KEY_PREFIX}`));
  const missing = originals.filter((key) =>
    Object.values(derivedKeysForOriginal(key)).some((copy) => !copies.has(copy)),
  );
  return { originals: originals.length, missing };
};

/** Ask the worker for a photo's copies, in the words S3 uses for a new upload. */
const messageFor = (bucket: string, key: string) =>
  JSON.stringify({
    Records: [
      {
        eventName: "ObjectCreated:Backfill",
        s3: { bucket: { name: bucket }, object: { key: encodeURIComponent(key) } },
      },
    ],
  });

/** Queue originals for the worker. Asking for the same photo twice does no harm: its copies are written again. */
export const queueOriginals = async (
  sqs: Pick<SQSClient, "send">,
  queueUrl: string,
  bucket: string,
  keys: string[],
): Promise<void> => {
  for (let start = 0; start < keys.length; start += BATCH_SIZE) {
    const batch = keys.slice(start, start + BATCH_SIZE);
    const { Failed } = await sqs.send(
      new SendMessageBatchCommand({
        QueueUrl: queueUrl,
        Entries: batch.map((key, index) => ({ Id: String(index), MessageBody: messageFor(bucket, key) })),
      }),
    );
    if (Failed?.length) {
      throw new Error(`SQS refused ${Failed.length} messages after ${start} were queued; run the command again`);
    }
  }
};
