import { S3Client } from "@aws-sdk/client-s3";
import { GetQueueUrlCommand, SQSClient } from "@aws-sdk/client-sqs";
import { parseArgs } from "node:util";
import { findOriginalsWithoutCopies, queueOriginals } from "./backfill.js";

const USAGE = "Usage: pnpm backfill <dev|staging> [--send] [--limit <photos>]";

const main = async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { send: { type: "boolean", default: false }, limit: { type: "string" } },
  });
  const [environment] = positionals;
  const limit = values.limit === undefined ? Infinity : Number(values.limit);
  if (!environment || positionals.length > 1 || !(limit > 0)) throw new Error(USAGE);

  // Both names come from Terraform (infra/modules/photo-storage), so a bucket can't meet another one's queue.
  const bucket = `everglow-photos-${environment}`;
  const { originals, missing } = await findOriginalsWithoutCopies(new S3Client({}), bucket);
  console.log(`${bucket}: ${originals} photos, ${missing.length} without both copies`);

  const keys = missing.slice(0, limit);
  if (!values.send) {
    console.log(`Nothing was queued. Add --send to queue ${keys.length}.`);
    return;
  }
  const sqs = new SQSClient({});
  const { QueueUrl } = await sqs.send(new GetQueueUrlCommand({ QueueName: `everglow-photo-uploads-${environment}` }));
  await queueOriginals(sqs, QueueUrl!, bucket, keys);
  console.log(`Queued ${keys.length} for the image worker.`);
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
