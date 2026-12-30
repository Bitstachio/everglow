# Photo derivative worker

Independently deployed Lambda for event photo derivatives. Product architecture and cleanup are documented in [photos-architecture.md](../../docs/photos-architecture.md#derivative-generation-ev-5); privacy controls are in [photo-privacy.md](../../docs/photo-privacy.md).

## Ownership and structure

The Nest API owns authorization, upload reservations and confirmation, Prisma rows, quotas, moderation evidence and orphan reconciliation. This worker only transforms S3 originals and removes their derived copies. It has no HTTP endpoints, database connection or Nest bootstrap. It uses its Lambda role through the AWS SDK credential chain; do not copy API access keys into its configuration.

| File                                               | Responsibility                                                                   |
| -------------------------------------------------- | -------------------------------------------------------------------------------- |
| `src/index.ts`                                     | Lambda wiring, SQS/S3 event decoding, per-message logs and partial-batch retries |
| `src/photo-derivative.service.ts`                  | S3 derivative lifecycle, with S3 client and logger injected                      |
| `src/derivatives.ts`                               | Pure image processing: rotate, resize and strip metadata                         |
| `src/heic.ts`                                      | Runs the HEIC decoder in a thread of its own, with a time and memory limit       |
| `src/heic-thread.ts`, `src/heic-decoder.ts`        | That thread, and the calls into libheif (WebAssembly)                            |
| `src/png-icc.ts`                                   | Gives decoded HEIC pixels their colour profile, so Sharp can convert them        |
| `src/errors.ts`                                    | Permanent (undecodable) versus retryable failures; decoder message sanitising    |
| `src/keys.ts`                                      | Original-to-derivative key mapping                                               |
| `src/logging.ts`                                   | Pino configuration for this runtime                                              |
| `src/backfill.ts`, `src/backfill-local.ts`         | Operator command that queues older photos without copies                         |
| `src/*.spec.ts`                                    | Colocated unit and worker-boundary regression tests                              |
| `scripts/build-lambda.mjs`                         | Deployment ZIP with Linux ARM64 Sharp binaries                                   |
| `api/src/photos/photo-derivative-orphan-source.ts` | API-owned cleanup backstop; uses the existing source registry                    |
| `infra/modules/photo-storage/image-processor.tf`   | Queue, role, Lambda and S3 notification resources                                |

Paths in the final two rows are relative to the repository root. The Lambda does not import API source files. The handler reuses its SDK client across warm invocations; each message gets a service with a correlated logger. Domain processing throws failures, and each is logged once:

- **Undecodable** originals (`UndecodablePhotoError`) are acknowledged, not retried: the same bytes fail the same way. That covers an empty object, a format the upload API does not accept, corrupt data, a HEIC that is still not decoded after 45 seconds (`timeout`), and an image that is too large to decode safely (`pixel_limit`): more than `MAX_INPUT_PIXELS` (128 MP), or more than `MAX_DECODED_BYTES` (512 MB) once decoded, counting channels and bit depth. Every 8-bit photo within the pixel cap fits; a 16-bit one fits up to 85 MP, or 64 MP with transparency. Both are read from the header, before any decode.
- **Anything else** (S3/SDK, network, unrecognised Sharp errors) returns the SQS message ID for retry. After 5 receives the message moves to the DLQ, whose depth alarm notifies the alerts topic.

Missing originals trigger cleanup; denied access remains a failure.

Each photo is decoded once: the original is rotated and shrunk to the 2048 px box as raw pixels, the large JPEG is encoded from those pixels and the thumbnail is resized from them. Reported `width`/`height` are the large rendition's, after EXIF rotation.

- **Thumbnail size.** 512 px on the long edge, and more when the short edge would otherwise be under 384 px, up to 1536 px. The gallery crops it to a square tile, so a tall screenshot or a panorama needs the extra length to look sharp there.
- **Transparent pictures** get white behind them in both copies. The original keeps its transparency.

### HEIC

iPhones take HEIC photos (HEVC inside), and Sharp's prebuilt libvips reads only their header. [`libheif-js`](https://www.npmjs.com/package/libheif-js) decodes the pixels: libheif and its HEVC decoder, compiled to WebAssembly. It is LGPL-3.0, like Sharp's own libvips, and used unmodified.

- **A thread per photo.** Decoders are where hostile files do damage. This one can only touch its own memory, it starts fresh for every photo, and its thread can be ended from outside, which is what the time limit does. Its memory is capped at 640 MB.
- **Upright already.** libheif applies the file's rotation, so Sharp must not rotate again.
- **Colours.** iPhone photos are in Display P3. Sharp can't be told that about raw pixels, so the shrunk picture gets its profile back as a PNG before Sharp converts it to sRGB. Some Android phones name their colours only by code numbers (nclx), without a profile. Display P3 with the sRGB curve is read from those too; any other numbers, or none, are treated as sRGB.
- **Strict.** A file that was cut off is refused. By default libheif would fill what is missing with black.
- **Not used:** depth maps, HDR gain maps and the small preview in the file. The copies are in standard range, like those of every other photo.

Measured with the built bundle in a container with the Lambda's memory and share of a processor (Apple M5; Lambda's own processors are slower), reading and writing a pretend S3:

| Photo         | Time  | Memory of the whole process, at most |
| ------------- | ----- | ------------------------------------ |
| 12 MP, 4.8 MB | 1.9 s | 191 MB                               |
| 24 MP, 9.6 MB | 2.5 s | 371 MB                               |
| 48 MP, 19 MB  | 3.9 s | 574 MB                               |

When updating `libheif-js`, run the tests: the calls use libheif's C interface, and `STRICT_DECODING` is a position in one of its structs.

## Local checks

Use Node.js 22 and pnpm 11.25.0 from this directory:

```sh
pnpm install --frozen-lockfile
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm process-local /absolute/path/to/photo.jpg /tmp/everglow-derived
pnpm build
```

`process-local` transforms a local file without AWS access. `invoke` is an AWS-backed smoke harness; set `AWS_S3_BUCKET` and `PHOTO_S3_KEY` explicitly, then supply authorized AWS credentials. It reads that original and writes its derived objects in the real bucket. It exits unsuccessfully if the message fails.

Tests use injected SDK instances and synthetic images, with no AWS credentials or network calls. The HEIC files in `src/fixtures` are four plain quarters written with macOS's own encoder (ImageIO), which stores them the way an iPhone does: 512 px tiles, a rotation, a Display P3 profile and a place in the EXIF. CI runs formatting, lint, typechecking, tests and packaging, then validates Terraform. Formatting matches `api/.prettierrc`; lint applies the API's general TypeScript and arrow-function rules. Nest HTTP exception rules apply only inside the API.

## Copies for older photos

Photos uploaded before the worker could read them have no copies: everything from before the worker existed, and HEIC from before it could decode it. `pnpm backfill` finds them and queues them for the deployed worker, which treats them like new uploads.

```sh
pnpm backfill dev                     # counts, changes nothing
pnpm backfill dev --send --limit 10   # queues ten, to try it
pnpm backfill dev --send              # queues the rest
```

- **Nothing runs it by itself.** No schedule, no deploy step, and without `--send` it only counts.
- **Deploy the worker first.** One that can't read HEIC acknowledges those photos and leaves them as they are.
- It runs with your own AWS profile, which needs `s3:ListBucket` on the bucket and `sqs:GetQueueUrl` and `sqs:SendMessage` on the queue. It lists names and never reads a photo, so it doesn't raise the read alert.
- Running it again is safe. Photos that got their copies are no longer counted; the ones that stay are the undecodable ones, each logged as `photo.derivatives.undecodable`.
- New uploads share the queue and wait behind a large batch, so send it when few people are adding photos.

## Logging

Use Pino structured fields and stable dotted `event` names, following [backend logging conventions](../../api/docs/logging-conventions.md). Logs include `service`, `env`, `awsRequestId` and `messageId`. Successful cleanup carries `audit: true`. Ignore notifications at debug level. Undecodable photos log `photo.derivatives.undecodable` at warn with `bucket`, `key`, `reason` and a sanitised decoder message. Retryable failures log `photo.derivatives.failed` at error with `bucket` and `key` (when the notification parsed), `errorType`, any HTTP status, and a message only when this worker wrote it. Raw errors, event bodies, SDK payloads, credentials and image bytes are never logged. `LOG_LEVEL` overrides the environment default; tests default to silent. The Lambda sets `NODE_ENV=production` and `LOG_LEVEL=info`.

Pino is configured here because this runtime has no Nest HTTP middleware. The API's HTTP logger remains in `api/src/common/logging/logging.config.ts`. Keep credential/contact-field redaction consistent between the two runtimes.

## Deployment

Build `dist/function.zip` before planning the Terraform in `infra/`, using the latest shared dev state. The build installs Sharp's Linux ARM64 (glibc) binaries from `pnpm-lock.yaml` with `--frozen-lockfile` and writes a deterministic ZIP (sorted entries, fixed timestamps and modes), then prints its SHA-256. Two builds of the same commit produce the same bytes, so Terraform's `source_code_hash` changes only with the code or lockfile. Building is local; deploying requires a separate Terraform apply. Ship the API orphan source with its reconciler enabled as well as the worker/removal notification changes to activate both cleanup paths.

Generation runs on S3 object creation, before upload confirmation, and does not make an image visible in the API. The API signs both copies (`thumbnailUrl`, `displayUrl`). HEIC decoding and backfill remain part of EV-5; the API sends no display link for HEIC and HEIF until then (`canHavePhotoCopies` in `api/src/photos/photos.constants.ts`).
