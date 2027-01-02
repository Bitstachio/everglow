# Photos — Architecture & v1 Plan

An event has many photos. Photos live in S3; metadata lives in the application database. The API never proxies image bytes — clients talk to S3 directly using short-lived presigned URLs.

> **2026-08-25:** the intermediate Gallery layer was removed — photos attach directly to events. Paths, schema, and permissions below reflect the current event-scoped design.

---

## 1. Uploading (naive walkthrough)

The three-step protocol this shares with avatars and event covers, and the per-purpose differences, are summarised in [uploads.md](./uploads.md).

**Goal:** user picks N photos from their phone, they end up safely in S3 and visible in the event, even if they background the app.

### Steps

1. **Mobile asks API for upload slots.**
   `POST /events/:eventId/photos/upload-urls` with the list of files (just `contentType` and `sizeBytes` per file — not the bytes), each with an optional `requestKey` that makes the request safe to send again ([uploads.md](./uploads.md#asking-for-upload-urls-again)).
2. **API mints slots.**
   For each file, API:
   - validates contentType allowlist + size cap
   - generates a `photoId` (uuid) and `s3Key = photos/{eventId}/{photoId}` (one bucket; the key never names the uploader, see the key layout below)
   - reserves the batch against the event's gallery storage and inserts a `Photo` row with `status: PENDING` per file — both in one transaction (see §9)
   - signs an S3 PUT URL (TTL ~1 hour, long enough to survive a backgrounded upload on flaky cellular), after the transaction has committed. The URL is bound to the key, the declared `contentType`, and the declared `sizeBytes`. S3 rejects a PUT whose `Content-Type` differs; whether it enforces a signed `Content-Length` is unverified against a real bucket (public reports say it does not), so the size guarantee is confirm's `HeadObject` check. It is also signed with `If-None-Match: *`, so the key is written once and a confirmed photo can't be replaced ([uploads.md](./uploads.md#each-key-is-written-once))
   - if presigning fails after the commit, deletes the batch's `PENDING` rows again so no quota is held for URLs that never reached the client
3. **API responds** with `[{ photoId, uploadUrl }, ...]`.
4. **Mobile uploads bytes directly to S3.**
   Uses the OS background uploader (iOS `URLSession` background config, Android `WorkManager`). Each PUT goes straight to S3 — API is not involved. Survives app being backgrounded or killed.
5. **Mobile calls confirm when uploads finish.**
   `POST /events/:eventId/photos/confirm` with `{ photoIds: [...] }`.
6. **API verifies each photo with S3 `HeadObject`.**
   - only the caller's own rows are considered; anyone else's ids report `NOT_FOUND`
   - object exists + size/contentType match → read the original once, record its SHA-256 on `sha256`, and flip the row to `READY` ([uploads.md](./uploads.md#the-photos-hash)); a read that fails leaves `sha256` null for the hourly backfill
   - an original with the bytes of a removed intimate image fails the whole confirm with 422 `PHOTO_REJECTED_MATCHES_REMOVED_IMAGE`: it is deleted and its slot released, and the rest stay `PENDING` ([moderation.md §7](./moderation.md#intimate-images-the-take-it-down-act))
   - missing → `MISSING`; the row is deleted, since nothing was uploaded
   - mismatched → `MISMATCHED`; the object and the row are deleted
   - the same bytes as one of the caller's own `READY` photos in the event, or as an earlier id in the request → `DUPLICATE`, with `existingPhotoId` when the caller can open that photo; the object and the row are deleted ([uploads.md](./uploads.md#the-same-photo-twice))
   - all three verdicts are final and release the slot's quota on the spot. After `MISSING` or `MISMATCHED` the client mints a new slot to retry; after `DUPLICATE` there is nothing to retry, since the photo is already there
7. **Done.** Photo shows up in the event on the next list call.

### Why presigned URLs

The client uploads straight to S3 without our API ever seeing the bytes. No bandwidth cost on the API. No memory pressure. Scales to any file size. The URL is cryptographically tied to one specific bucket + key + `Content-Type` + `Content-Length` (the S3 presigner leaves `Content-Type` unsigned unless asked, so `S3Service` names both headers explicitly), so it can't be repurposed for another key or type. Treat the size binding as best effort until it is tested against the bucket: confirm re-checks the real size regardless (see [uploads.md](./uploads.md)).

### S3 key layout

One shared bucket per environment (`everglow-photos-dev`, etc.). Objects are grouped by event:

```
photos/{eventId}/{photoId}
```

The key names the event and the photo, never the uploader (`buildPhotoS3Key`). Every presigned URL carries the key, so an uploader id in it would let any member group a person's photos across events by that id, and it would stay on photos kept after the person deleted their account ([account-deletion.md §6a](./account-deletion.md#6a-what-happens-to-the-accounts-data)). The key is unique because the photo id is: a fresh UUID that is also the row's primary key, with `Photo.s3Key` unique on top. The `s3Key` is stored on the `Photo` row at slot creation; the one thing that changes it is account deletion with `?photos=KEEP` moving a photo off the older layout below.

Two older layouts are still on rows and in the bucket, and every path that reads keys accepts all of them (`isPhotoS3Key`, the derived-key helpers, the image processor):

- `photos/{uploaderId}/{eventId}/{photoId}`, minted from #38 until EV-205. When the uploader deletes their account with KEEP, prep queues each such photo in the account-deletion outbox and the drain copies the original and its renditions to `photos/{eventId}/{photoId}`, points the row (and any report evidence still waiting for its copy) at the new key, then deletes the old objects. Photos of accounts that still exist keep their key; nothing about them is exposed that the uploader id on the row does not already say to the members who can see it.
- `photos/{eventId}/{photoId}` from before #38, the same shape as today's.

Photos kept by accounts deleted before EV-205 still carry their former uploader's id. The one-off migration below moves them with the same machinery; it is opt-in and run by hand, once, in the environment whose database owns the bucket:

```sql
-- Queue every kept photo whose uploader is gone and whose key still names one.
INSERT INTO "AccountDeletionOutbox" ("id", "userId", "action", "s3Key", "photoId", "targetS3Key", "createdAt")
SELECT gen_random_uuid(), split_part("s3Key", '/', 2)::uuid, 'REKEY', "s3Key", "id",
       'photos/' || "eventId" || '/' || "id", now() - interval '1 hour'
FROM "Photo"
WHERE "addedById" IS NULL AND "status" = 'READY'
  AND "s3Key" ~ '^photos/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}$'
ON CONFLICT ("action", "s3Key") DO NOTHING;
```

The account-deletion reconciler drains entries older than 10 minutes on its next run, in batches of 500 (`ACCOUNT_DELETION_RECONCILER_ENABLED` must be on there). Progress is the row count left in `AccountDeletionOutbox` with `action = 'REKEY'`; a photo whose move keeps failing is dropped after 24 attempts with `user.account.deletion_outbox.given_up` and keeps its old key. Each move is a copy, an update and a delete, so running the statement again only queues what is left. Evidence copies already made (`evidence/{reportId}/{original key}`) keep the key they were copied from; they go with their report.

### Why a PENDING/READY status

We create the row _before_ the upload happens (so we have a `photoId` to sign against). If the upload never completes, the row would still exist — filtering reads to `READY` hides those, and a cleanup job (or S3 lifecycle rule) eventually deletes them.

---

## 2. Previewing an event's photos (pagination)

**Goal:** user opens an event, sees a grid of photos, scrolls through hundreds without dying.

### Endpoint

`GET /events/:eventId/photos?cursor=<opaque>&limit=50`

- **Cursor-based pagination** (not offset). The cursor is the `createdAt` + `id` of the last photo returned, base64url-encoded and opaque to clients (`api/src/common/pagination/keyset-cursor.ts`, shared with the report list). Cheaper than `OFFSET N` at large N, and stable when new photos are added mid-scroll.
- **Applied as a keyset `WHERE`**, not as Prisma's `cursor: { id }`. Prisma resolves the cursor row's sort values at query time, so once that photo is deleted the next page comes back empty and the client thinks the list ended; `(createdAt, id) < (cursorCreatedAt, cursorId)` does not need the row to exist and hits the `(eventId, status, createdAt)` index directly.
- **Malformed cursor** (anything but a `nextCursor` this API produced) → **400** `Invalid cursor`, never an empty page.
- **Filters to `status = READY`** automatically. Pending/failed photos are invisible.
- **Filters out photos hidden by moderation**: ones the caller reported, ones whose open reports reached the event's threshold, and ones of a blocked uploader (either direction). Organizers of the event see everything. The rules and the shared `PhotoVisibilityService` filter are in [moderation.md](./moderation.md#5-hiding-reported-photos).
- **Default sort:** newest first (`createdAt DESC, id DESC`).

### Response

```json
{
  "items": [{ "id": "...", "url": "https://s3...original", "thumbnailUrl": "https://s3...thumb.webp", "displayUrl": "https://s3...large.jpg", "contentType": "image/jpeg", "createdAt": "..." }],
  "nextCursor": "..."
}
```

Each `url` is a freshly signed original-image URL (TTL ~15 min); `thumbnailUrl` signs the small WebP copy at `derived/{originalKey}/thumb.webp` and `displayUrl` the 2048 px JPEG copy at `derived/{originalKey}/large.jpg`, for the same time. `displayUrl` may be null in the contract, for a format that never gets copies; today every format gets them. All of them use the same authorized, caller-visible photo rows. No raw keys are exposed, and signing adds no database query or S3 existence lookup per photo. URLs are not stored.

### Derivative generation (EV-5)

PR #251 added S3 → SQS → Lambda generation in `functions/image-processor`. New objects under `photos/` produce a small WebP thumbnail ([its size](../functions/image-processor/README.md#ownership-and-structure)) and a 2048 px JPEG display copy at `derived/{originalKey}/thumb.webp` and `derived/{originalKey}/large.jpg`. Rotation is baked in and metadata is stripped. Generation starts on object creation, before API confirmation; the API exposes a URL for each. HEIC is decoded by libheif in WebAssembly, in a thread per photo ([worker README](../functions/image-processor/README.md#heic)). Photos from before that get their copies when someone runs the worker's [backfill command](../functions/image-processor/README.md#copies-for-older-photos).

**The API deletes both copies itself.** Every path that deletes a photo original sends its `thumb.webp` and `large.jpg` keys in the same S3 `DeleteObjects` batch (`deleteObjectsWithDerivatives` in `api/src/photos/photo-object-deletion.ts`): `DELETE /photos/:photoId`, a `MISMATCHED` confirm, the stale-PENDING sweep (§10), a moderator's `REMOVE_PHOTO`, `PhotoPurgeService.purgeObjects()` (event delete, gallery close, leaving or being removed with `photos=DELETE`, account deletion, platform enforcement) and the evidence job's delete of an original once its copy exists. Derived keys come from one helper, `buildPhotoDerivativeS3Keys()` in `photos.constants.ts`, and `photos.constants.spec.ts` imports `functions/image-processor/src/keys.ts` to pin the two layouts together. A derived key that was never written (undecodable, or not processed yet) is a no-op in `DeleteObjects`. A derived key S3 refuses does not fail its original: the backstops below reclaim it.

Derivatives follow their original through the evidence check ([moderation.md §7](./moderation.md#7-evidence-deletes-and-retention)). Every delete path asks `EvidenceService.preserveBeforeDelete()` about the originals first, and only the deletable ones are expanded with their derived keys. When a reported original is retained because its evidence copy failed, its copies stay too, and the evidence job deletes all three once the copy succeeds. The copies are not evidence, but keeping them adds no exposure the retained original does not already carry (no row serves them, and the original holds the same image at full size), and it keeps one rule: a photo's renditions go when its original goes.

The removal notification and the orphan reconciler stay as backstops. Original removal notifications delete both copies. Late create notifications for missing originals also clean up, and the worker checks the original again after both writes settle to handle concurrent deletion. Access denied is retried, never interpreted as absence. The role needs `s3:ListBucket` so missing originals return 404 ([S3 HeadObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html)). One queue message is delivered per invocation so ten large images do not share a 60-second budget.

`PhotoDerivativeOrphanSource` also registers `derived/photos/` with the existing daily reconciler, using the same minimum age and batch cap. It removes known derivative keys whose original has no Photo row and is not awaiting an evidence copy (`findKeysAwaitingQuarantine`, the same check the photos source makes), including leftovers from before the API deleted them, batches whose derived keys failed, and interrupted workers. Enable the reconciler only in the environment whose database owns `AWS_S3_BUCKET` (§11): anywhere else it would read another environment's live renditions as orphans. Neither backstop is the deletion guarantee; the API's own batch is.

The worker keeps SQS transport handling separate from the S3 lifecycle service and pure image processing, with injected SDK/logger dependencies. It has no Nest or Prisma dependency; HTTP rules and database ownership stay in the API. See the [worker README](../functions/image-processor/README.md) for structure, checks and deployment.

The Lambda package uses the exact Sharp version installed from the lockfile. CI runs processor tests/build and Terraform validation before passing the aggregate check.

Generation can finish after a new photo is listed. A signed thumbnail URL is not a guarantee that the object exists. Older photos that were not backfilled, and photos whose processing failed, have only an original. Clients wait briefly for a new photo's thumbnail, then show the original in its place (EV-222), so an event full of such photos doesn't show a grid of empty tiles. The display copy is no cheaper fallback: a photo without a thumbnail almost never has one, since both are written by the same job.

### Why square grid + `object-fit: cover`

We don't store image dimensions. Apple-Photos-style uniform square grid lets the client crop on display without knowing aspect ratio. Simpler schema, no client-supplied metadata to validate.

---

## 3. Downloading (per image)

**Goal:** user taps a photo, sees it full-size with zoom.

### Endpoint

`GET /photos/:photoId`

- Returns single photo metadata + presigned GET URL (TTL ~15min).
- Applies the same moderation filter as the list: a photo that is hidden from the caller there is a **404** here ([moderation.md](./moderation.md#the-shared-filter)).
- Returns `url` (original), `thumbnailUrl` and `displayUrl`, using the same filtering and signing as the list.

### Viewing, saving and caching

Opening a frame loads its display copy, or the original when there is none. The original is downloaded when someone zooms in, and by Save, Save all and Share. Cache keys must identify the variant separately (`photo:{id}:thumbnail`, `photo:{id}:display` and `photo:{id}:original`), so a cached copy can never satisfy a full-size request. The viewer's rules are in [photo-gallery.md](../mobile/docs/photo-gallery.md).

Presigned URLs change between API reads. Image components may use a stable per-photo, per-variant cache key rather than the changing signature. A photo whose copies load never downloads its original until it is zoomed, saved or shared.

On mobile, every small preview (the event's photo grid, the preview rows on the new-event and end-early screens, the viewer's thumbnail row, the upload list) loads through `photoPreview()` in `features/events/lib/photo-preview.ts` and `RetryingPhoto`. Failures are counted per cache key for the session, so a re-signed URL or a remounted preview doesn't start over:

- A photo added in the last 10 minutes may still be waiting for its thumbnail, which is tried four times in all (after 2, 5 and 10 seconds) before the original is shown instead.
- An older photo's thumbnail is tried once more, two seconds later, before the original is shown: one refusal can be a passing one as easily as a thumbnail that was never written. A thumbnail link that is empty goes straight to the original.
- A photo whose `displayUrl` is null never gets copies, so its thumbnail is never asked for: its original shows at once.
- The original loads at low priority under `photo:{id}:original`: the key the viewer uses, so opening the photo doesn't download it again. It is decoded at the preview's size, not its own (`enforceEarlyResizing` on iOS; Android downscales by default). The cost is the original's size once per photo per device (a few MB for a phone photo) instead of the small WebP thumbnail, and only for photos with no thumbnail. How many load at once follows what the lists keep mounted: the event's photo grid about ten screens either side (FlatList's default window), the viewer's thumbnail row two.
- While a new photo's original shows, its thumbnail is still asked for out of sight, at about 20, 40, 70 and 130 seconds, and takes the original's place once it loads. After that, and for an older photo at once, the original stays for the session; a thumbnail written later is used from the next launch.
- If the original fails too (tried four times), the preview stays empty and still opens the viewer, which has its own Try again. Those failures are counted apart from the photo's own, so a preview that gave up never blanks the same photo in the viewer or on a report.
- Only an answer of 403 or 404 counts as missing. After any other failure (a bad network) the preview never loads the original: it asks for the thumbnail again after 1.5, 3, 5, 10, 20, 30 and 60 seconds, then once a minute, and at once when someone pulls to refresh or the phone reconnects.
- A 403 on a link that is past the time written in it (`X-Amz-Date` and `X-Amz-Expires`) is waited out in the same way, until the list has signed the link again. It counts as missing after all if another link was refused before it, so a phone whose clock is ahead still gets to the original.
- A load that fails while the phone has no network isn't counted at all: it says nothing about whether the image exists. The preview keeps its placeholder and asks for the same image again once the network is back.

In the list of reports a photo is a preview like any other, blurred while the photo is hidden or with Everglow. A report's own page loads the display copy as soon as it opens, blurred on the phone, and a tap to look only takes the blur away; it loads the original only when there is no copy (`report-photo.tsx`). The viewer's page keeps the thumbnail under the picture it loads.

The photo viewer gives up on an original only after 30 seconds without a byte arriving, and its Try again renews that one photo's links with this endpoint instead of refetching the event's pages.

Saving on mobile (`features/events/api/save-event-photos.ts`) asks only to add to Photos (`requestPermissionsAsync(true, ["photo"])`: iOS's add-only prompt, storage on Android 10 and older, nothing on Android 11 and later). A link from a list fetched more than 10 minutes earlier is renewed with this endpoint before downloading, and a download that fails on a younger link is tried once more with a new one. Each download goes to its own temporary file, and only one save runs at a time. Trying Save all again after it partly failed saves only the frames it missed.

---

## 4. Schema (Prisma)

```prisma
model Photo {
  id          String      @id @default(uuid())
  eventId     String
  event       Event       @relation(fields: [eventId], references: [id], onDelete: Cascade)
  s3Key       String      @unique
  contentType String
  sizeBytes   Int
  status      PhotoStatus @default(PENDING)
  sha256      String?     @db.Char(64) // set at confirm (EV-201)
  createdAt   DateTime    @default(now())

  @@index([eventId, status, createdAt])
  @@index([sha256])
}

enum PhotoStatus {
  PENDING
  READY
}
```

Composite index supports the paginated list query (`WHERE eventId = ? AND status = 'READY' ORDER BY createdAt DESC`).

---

## 5. Delete

`DELETE /photos/:photoId`

1. Verify caller can delete the photo (CASL: organizer any, uploader own, whether or not the uploader is still a member; see §9). In an event under review or suspended, only the uploader may: an organizer gets 403 `EVENT_UNDER_REVIEW` or `EVENT_SUSPENDED` ([moderation.md](./moderation.md) §7). Someone else's photo that the caller can't open (hidden from them, not confirmed yet, or in a closed or suspended event) is the same 404 as from `GET /photos/:photoId`.
2. In one short transaction that locks the event's reports and the photo's row: settle the photo's open reports and delete the row. For someone else's photo, the event is checked again here with its row locked, so a suspension, a review or the close comes either before the delete or after it. A report being saved goes first; one that comes later finds no photo (404).
3. After the commit: `PhotoPurgeService.purgeObjects()`, as for leaving, removing a member and closing a gallery. A reported photo is copied to evidence before its file is deleted ([moderation.md](./moderation.md) §7). Then the S3 object goes, with its thumbnail and display copy in the same `DeleteObjects` batch (§2, [derivative generation](#derivative-generation-ev-5)).

The row goes first, so no lock and no database connection waits for S3: deletes, reports and decisions in the event go on while storage is slow. What S3 refuses is asked for twice more, then logged as `event.photos.purged` at `error` and left to the orphan reconciler (§11). The caller gets a 204 either way: the photo is gone from the app and its quota is released. The reconciler therefore has to be on in production.

A reported photo's file stays until its copy exists. If the copy fails, the daily evidence job tries again, and the reconciler leaves the file and its derived copies alone while a report still needs them (`EvidenceService.findKeysAwaitingQuarantine`). If the API stops between steps 2 and 3, the file itself stays for as long as the report does.

`PENDING` rows can be deleted too. The uploader holds the `photoId` from `upload-urls`, and deleting it cancels the slot and releases its quota. Like any of the uploader's own photos, this works even after they have left or been removed from the event (§9). S3 `DeleteObject` on a key that was never written is a no-op.

### Event delete

`DELETE /events/:eventId` takes every photo of the event with it, objects included, and the event's cover image ([image-uploads.md §5](./image-uploads.md#5-event-covers-apisrcevents)):

1. In one transaction: read the `s3Key` of every `Photo` row of the event, then delete the event (`onDelete: Cascade` removes the rows). The deleted row carries the cover key, which joins the list.
2. After the commit: `PhotoPurgeService.purgeObjects()` deletes the objects with S3 `DeleteObjects`, 1000 keys per request (`S3Service.deleteObjects`). Each photo original takes its `thumb.webp` and `large.jpg` keys into the same batch; the cover does not have any. Its counts are about the originals; derived keys that fail are logged as `derivativesFailed`.

The order is that of the single-photo delete. With the rows removed first no member can ever see a photo whose object is missing, and every uploader's quota is released immediately. What is at stake after the commit is only storage cost: a purge that fails, in part or as a whole, is logged at `error` with the counts and leaves orphans, which is exactly what the daily reconciler (§11) reclaims. The purge never fails the request. The same holds for a slot minted between the key read and the commit: its row is cascaded, its object (if the upload still lands) is an orphan.

---

## 6. Edge cases handled in v1

| Case                                                            | Mitigation                                                                                                                                                                                                             |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Client uploads, never confirms                                  | Row stuck PENDING. List filters to READY. Hourly cleanup deletes rows + S3 objects older than 24h (§10).                                                                                                               |
| Client mints slots and never uploads, or the URL expires first  | Nothing can land on the key once the URL has expired. The hourly sweeper releases such slots about 75 minutes after minting (§10); `DELETE /photos/:photoId` releases one at once.                                     |
| Client confirms without uploading                               | `HeadObject` returns 404 → confirm reports MISSING and deletes the row; the quota is released immediately.                                                                                                             |
| Wrong contentType / oversize file                               | `Content-Type` is signed into the PUT URL, so S3 rejects a wrong type; `Content-Length` is signed too but its enforcement is unverified. `HeadObject` verifies both at confirm; a mismatch deletes the object and row. |
| Upload completes but confirm response lost                      | Confirm is idempotent — already-READY photoIds return READY again.                                                                                                                                                     |
| Someone else's photoId in a confirm call                        | Confirm only considers the caller's own rows; other ids report NOT_FOUND and are never released.                                                                                                                       |
| Presigning fails after the quota reservation                    | The batch's rows are deleted again before the error is returned, so no quota is held for URLs the client never received.                                                                                               |
| Uploader leaves or is removed from the event mid-upload         | They can no longer confirm, but `DELETE /photos/:photoId` still works for their own PENDING slots; otherwise the sweeper releases them.                                                                                |
| Event deleted with pending uploads                              | `onDelete: Cascade` removes rows; the objects of every photo of the event are purged right after the commit (§5). Anything that fails, or lands later, is an orphan for the reconciler (§11).                          |
| App killed mid-upload                                           | OS background uploader resumes. Presigned URL TTL is 1h to give it room.                                                                                                                                               |
| Two devices upload simultaneously                               | Each has its own photoId. No conflict.                                                                                                                                                                                 |
| Two `upload-urls` calls for the same gallery race near its limit| Usage check + insert run in one transaction under the gallery's lock; the second one waits, then sees what the first one took (see §9).                                                                               |
| Presigned URL leaked                                            | TTL 1h, limited to one key, content type, and length. Worst case: attacker uploads a file of exactly the declared shape to one key the owner already reserved.                                                         |

---

## 7. Improvements (deferred past v1)

These are explicitly **not** being built now. Listed so we know what we're skipping and why.

### Server-side

- **S3 Event Notifications** for confirm. Replace client `/confirm` with EventBridge → API webhook → flip READY. More reliable but requires infra.
- **Multipart upload** for files >5MB. Lets uploads resume after network drops. Worth it once average photo size grows.
- **Async processing queue** (SQS) for any post-upload work (EXIF strip, virus scan, ML tagging).
- **S3 lifecycle rule** to auto-delete `pending/*` keys after 24h. One-time bucket config, no code. (Could ship as part of v1 if we add a `pending/` prefix.)
- **Idempotency keys** on `/upload-urls` so retried requests don't mint duplicate rows.
- ~~**Per-event quota** checks before issuing upload slots.~~ Implemented: each gallery's storage limit comes from its event's plan (§9).
- **Denormalized storage counter** (`storageUsedBytes` on the event row, bumped under `SELECT … FOR UPDATE`) if `SUM(sizeBytes)` per reservation becomes too expensive. Same transaction shape as today, more places to keep in sync (delete, cleanup).
- **Rate limiting** on `/upload-urls` to prevent abuse.

### Reads / performance

- **Thumbnail generation** (server-side via `sharp` at confirm time, or on-the-fly via S3 Object Lambda + CloudFront). Add when grid scroll feels slow on cellular.
- **CloudFront distribution** with signed cookies. Replaces per-request presigned URLs with stable CDN URLs that cache well on mobile.
- ~~**EXIF stripping** for privacy (location data on photos).~~ Implemented in the app: it takes the location out of its copy before the upload ([photo-uploads.md](../mobile/docs/photo-uploads.md#app-lifecycle)). The API stores what it is sent.
- **Width/height stored at confirm** if mobile ever needs non-square layouts.

### Reliability

- ~~**Cleanup sweeper** — cron job that deletes PENDING rows older than 24h and their S3 objects.~~ Implemented: `PhotoPendingCleanupService` runs hourly via `@nestjs/schedule`.
- ~~**Orphan reconciler** — periodic scan that finds S3 objects without matching DB rows (e.g., from failed deletes) and removes them.~~ Implemented: `S3OrphanReconcilerService` runs daily via `@nestjs/schedule` (§11).

### Mobile-side (not server concern, listed for completeness)

- Optimistic UI — show photo in grid using local file URI the moment upload starts, swap to remote URL after confirm.
- Custom cache key (by `photoId`) so cache survives URL re-signing.
- Background upload via native OS APIs.

---

## 8. TODOs for v1

In order of implementation:

- [x] **Prisma schema** — add `Photo` model + `PhotoStatus` enum + composite index. Generate migration. (Reshaped the pre-existing `Photo` model; kept `addedById` for attribution and delete-own-photo rules.)
- [x] **CASL** — register `Photo` subject. Permissions derive from the parent `Event`'s access levels. (Read: any member. Create: organizer + participant. Delete: organizer any, uploader own.)
- [x] **`S3Service.headObject`** — existence + size/contentType lookup used by confirm. (Prerequisite discovered during implementation.)
- [x] **Photos module skeleton** — `photos.module.ts`, `photos.service.ts`, `photos.controller.ts`, DTOs. Mirror the existing `events` module shape.
- [x] **`POST /events/:eventId/photos/upload-urls`** — batch mint presigned PUT URLs (1h TTL), create PENDING rows in one transaction. Enforce contentType allowlist + max size + max batch size.
- [x] **`POST /events/:eventId/photos/confirm`** — batch HeadObject verify, flip to READY, return per-photoId result (`READY` / `MISSING` / `MISMATCHED` / `NOT_FOUND` / `DUPLICATE`).
- [x] **`GET /events/:eventId/photos`** — cursor-paginated list of READY photos with presigned GET URLs.
- [x] **`GET /photos/:photoId`** — single photo with presigned GET URL. Non-READY photos 404, matching list invisibility.
- [x] **`DELETE /photos/:photoId`** — row delete then S3 delete.
- [x] ~~**Per-user storage quota**~~ — replaced by gallery storage per event (§9).
- [x] **Race-safe quota reservation** — usage check + PENDING insert in one transaction, one after the other per gallery.
- [x] **Pending photo cleanup** — hourly sweeper deletes stale `PENDING` rows and S3 objects (default age: 24h).
- [x] ~~**Per-user storage limit**~~ — `User.storageLimitBytes`; removed with the personal quota.
- [x] ~~**Storage limit grants**~~ — removed; storage added to one gallery is `Event.bonusStorageBytes`.
- [x] **Orphan reconciler** — daily scan deletes S3 objects under `photos/` that no `Photo` row references (§11).
- [x] **Signed upload shape** — `Content-Type` and `Content-Length` are signed into the PUT URL. S3 enforces the type; size enforcement on PUT is unverified, so confirm remains the size guarantee.
- [x] **Rejected slots released at confirm** — MISSING deletes the row, MISMATCHED deletes the object and the row; quota returns immediately instead of after the sweep. Confirm is scoped to the caller's own rows, and uploaders can delete their own PENDING rows without event access.
- [x] **Expired empty slots released early** — the sweeper drops PENDING rows whose URL has expired and whose key holds no object on its next run, instead of at the 24h cutoff (#48).
- [x] **Unit tests** — service-level, mock `S3Service` and `PrismaService`.
- [x] **Integration tests** — HTTP/controller-level, with auth + CASL (see [Testing](../api/docs/testing.md)).
- [x] **OpenAPI regen** — `pnpm run openapi:generate` so mobile picks up the new contract. (Regenerated alongside each endpoint; request DTOs need explicit `@ApiProperty` — the swagger CLI plugin does not run under the ts-node openapi script.)
- [x] **README update** — implementation status is tracked in this checklist.

### Out of scope for v1 (tracked as future work)

- ~~Cleanup sweeper for PENDING rows~~ (hourly job deletes PENDING rows older than 24h and their S3 objects)
- Idempotency keys
- Paid plans and storage add-ons per event ([event-quotas.md](./event-quotas.md)); the payment webhook and its idempotency are still future work
- Thumbnails
- CloudFront
- S3 Event-driven confirm
- Multipart upload

---

## 9. Gallery storage

Each event's gallery has a storage limit: its plan's `storageLimitBytes` (3 GB on the free plan) plus `Event.bonusStorageBytes`. Everything uploaded to the event counts, whoever uploaded it. The plans, and what happens when a limit is reached, are in [event-quotas.md](./event-quotas.md). There is no personal storage limit.

- **Usage:** `SUM(sizeBytes)` over the gallery's photos with `status IN (PENDING, READY)`. Pending rows count so clients cannot bypass the limit by minting slots without confirming.
- **Enforcement:** `PhotoStorageService.reserveUploadBytes()` in `PhotosService.createUploadSlots()`, after CASL authorization. It refuses a closed gallery (`EVENT_GALLERY_CLOSED`), then runs `EventPlanService.assertGalleryHasRoom()` (the usage query) and the `createMany` of the batch's PENDING rows in **one transaction that first takes the gallery's lock**; presigned URLs are minted only after it commits.
- **Over the limit:** **403** with `EVENT_STORAGE_LIMIT_REACHED`.
- **Read API:** each event's `limits.storageBytes` and `usage.storageBytes`, as decimal strings (bigint-safe JSON).
- **Raising one gallery's limit** is a row update, not a redeploy: `UPDATE "Event" SET "bonusStorageBytes" = "bonusStorageBytes" + 5368709120 WHERE id = '…';` Paid add-ons will do the same.

### Why the check and the insert share a transaction

A plain check-then-insert is two statements, and nothing stops two requests from interleaving them:

```
limit 3 GiB, used 2.9 GiB, each request wants 200 MiB

A: SUM → 2.9 GiB → ok → INSERT 200 MiB
B: SUM → 2.9 GiB → ok → INSERT 200 MiB   (A's rows are not visible yet)
→ 3.3 GiB used, ~300 MiB over the limit
```

The same interleaving happens across two API instances behind a load balancer. So the transaction first takes a Postgres advisory lock on the gallery (`lockForTransaction`, as joins do for their event), held until it commits. Reservations for one gallery run one after the other, and each reads the usage the one before it left. Other galleries aren't affected.

- **People wait instead of being refused.** Thirty people adding photos at the same moment each wait for the ones before them. A reservation is a handful of short queries, so the last of them waits a second or two.
- **They wait before they take a database connection.** Each API instance keeps its own line per gallery (`Lines`), so one busy gallery uses one of its ten connections and the other events go on as usual. The lock keeps the instances apart.
- **Default isolation (`READ COMMITTED`), on purpose.** Each statement then sees what was committed before it. `Serializable` takes its snapshot before the wait for the lock ends, so it would read stale usage and abort.
- **Giving up:** a batch whose turn doesn't come within 8 seconds (`STORAGE_RESERVATION_MAX_WAIT_MS`) fails with **409** `STORAGE_RESERVATION_CONFLICT`. Nothing is saved, and `photo.storage.reservation_conflict` is logged at `warn`. The app sends the same batch once more by itself.
- **Everything in the transaction goes through it,** the event's plan too. A read that needs a second connection can leave every connection waiting for another one.
- **Scope:** event lookup and CASL run before the transaction; S3 presigning runs after commit, so a slow S3 call never holds the lock.

### What it does not cover

- A client under-reporting `sizeBytes` — `Content-Length` is signed into the URL, but S3 enforcing it on a PUT is unverified (a presigned POST with a `content-length-range` policy is the documented way to enforce size). An object of the wrong size that lands is deleted at confirm together with its row, so usage stays right.
- Orphaned S3 objects — reclaimed by the daily reconciler (§11). Stuck PENDING rows are swept hourly (§10).
- Multi-region deployments without a shared database — there is no cross-region serialization.
- Cheaper reads — usage is still `SUM(sizeBytes)` on every reservation. If that becomes a hotspot, the follow-up is a denormalized `storageUsedBytes` counter on the event row, updated under `SELECT … FOR UPDATE` (§7), which replaces the `SUM` inside the same transaction shape.

Because `PENDING` rows count toward usage, an upload slot holds gallery storage from the moment it is minted. Three things release it early: a confirm that reports `MISSING`, `MISMATCHED` or `DUPLICATE` (the verdict deletes the slot), a presign failure (the batch is rolled back), or the uploader calling `DELETE /photos/:photoId` with the id from `upload-urls`, which is allowed for their own `PENDING` rows even after they lose event access. A slot that is neither confirmed nor deleted waits for §10, which has two cutoffs: once the upload URL has expired, a slot with no object at its key is released on the next hourly run, since nothing can ever land on it; a slot whose object did land keeps its storage until the 24h cutoff, because the uploader may still confirm it. Reads still filter to `READY`, so a pending slot never shows up in a list.

Charging at mint rather than at confirm is deliberate. Not counting pending rows would let a client mint slots past the cap and confirm them later; the reservation in the transaction above is what makes the cap hold. The cost is the window between an abandoned slot and its release, which the expired-slot tier keeps to about an hour and a quarter plus the wait for the next run.

### Photos of people who left

A gallery holds everything uploaded to it until it closes, including photos by people who have since left or been removed:

- **Leaving asks.** `POST /events/:eventId/leave?photos=KEEP|DELETE`: `KEEP` (the default) leaves the photos in the event, still credited to them and counted in its gallery; `DELETE` removes them now. An organizer removing someone chooses the same way ([moderation.md](./moderation.md)). Once the gallery has closed, `DELETE` deletes nothing. Both are decided with the event's row locked, so a close comes either before the choice or after it.
- **The choice is final in the app.** Nothing lists a person's photos in events they are no longer in, and kept photos go when the gallery closes. The uploader can still delete one by id (`DELETE /photos/:photoId`, CASL `addedById`), member or not.

Leaving and being removed delete through one routine (`deleteUploadsInTransaction`), so they close reports and free gallery storage the same way.

---

## 10. Stale PENDING cleanup

Upload slots that are never confirmed leave `PENDING` rows (and may leave S3 objects). A background job reclaims them in two tiers, run back to back:

- **Service:** `PhotoPendingCleanupService.cleanupStalePendingPhotos()`
- **Schedule:** hourly via `PhotoPendingCleanupScheduler` (`@nestjs/schedule`)
- **Stale tier:** rows older than `PHOTO_PENDING_CLEANUP_MAX_AGE_HOURS` (default **24h**, must exceed the 1h presigned upload TTL) are deleted whatever S3 holds: the row first, guarded on `status = PENDING` so a late confirm that made the photo `READY` since the scan keeps it, then the object in one `DeleteObjects` batch with its thumbnail and display copy (an object that landed may already have been rendered). An object S3 refuses to delete is an orphan for §11
- **Expired tier:** rows younger than that but older than `EXPIRED_UPLOAD_SLOT_AGE_SECONDS` (the 1h URL TTL plus a 15 minute grace, so a PUT that started before expiry has finished streaming) get a `HeadObject`. No object means nothing can ever land on the key, and the row is deleted, guarded on `status = PENDING` so a confirm that verified a late object in the meantime keeps its photo. An object means the uploader may still confirm: the row is kept and falls to the stale tier at 24h. That answer is final, because the expired URL accepts no other PUT, so it is written on the row (`Photo.foundInS3At`) and later runs don't ask S3 about it or count it in their batch
- **Batch:** up to `PHOTO_PENDING_CLEANUP_BATCH_SIZE` rows per tier per run (default **100**)
- **Disable:** set `PHOTO_PENDING_CLEANUP_ENABLED=false`

A row delete that fails is logged and retried on the next run; successful deletes are not rolled back. A slot that was confirmed or cancelled since the scan is skipped, not counted as failed. Each tier logs its own completion event (`photo.pending_cleanup.completed`, `photo.pending_cleanup.expired_completed`) with counts.

This job is what makes the gallery storage in §9 self-correcting. Without it an abandoned upload holds its bytes against its gallery's limit permanently; without the expired tier it held them for a day while charging for bytes that never existed. The residual window is the grace plus the wait for the next run, and `DELETE /photos/:photoId` closes it for a client that knows it gave up.

---

## 11. S3 orphan reconciler

The database is the source of truth for photos, so a row can disappear while its object stays in the bucket: an event delete whose post-commit purge failed or raced an in-flight upload (§5), an account delete whose purge failed, a row removed by hand, or objects left under the pre-#38 `photos/{eventId}/{photoId}` layout. Orphans never count toward quota (usage is a `SUM` over rows) but they are billed, so a daily job reclaims them.

The job is not specific to photos. It lives in `api/src/storage` and walks a registry of owned prefixes (`OrphanSourceRegistry`); `photos/` is the source `PhotoOrphanSource` registers, single-image prefixes such as `avatars/` and `event-covers/` register theirs ([image-uploads.md §6](./image-uploads.md#6-orphan-reconciler)), and `evidence/` is registered by `EvidenceOrphanSource` ([moderation.md §7](./moderation.md#7-evidence-deletes-and-retention)). A photo or cover object that a report's evidence still needs, because its copy failed, counts as referenced, so the reconciler never deletes it. What follows describes the shared job and the photos source.

- **Service:** `S3OrphanReconcilerService.reconcileOrphanedObjects()`
- **Schedule:** daily at 03:00 via `S3OrphanReconcilerScheduler` (`@nestjs/schedule`). Every run lists every registered prefix end to end, which is not worth doing hourly, and orphans cost money rather than correctness.
- **Walk:** `S3Service.listObjects()` (`ListObjectsV2`) under each registered prefix (`photos/` here), one page of up to 1000 keys at a time, end to end on every run. Nothing is loaded into memory beyond the current page.
- **Candidates:** keys shaped like `photos/{eventId}/{photoId}` or the older `photos/{uploaderId}/{eventId}/{photoId}` (UUID segments, `isPhotoS3Key()`), with `LastModified` older than `PHOTO_ORPHAN_RECONCILER_MIN_OBJECT_AGE_HOURS` (default **24h**, `0` disables the buffer; a source may set a floor under it, which image prefixes do). Anything else under the prefix is skipped and never deleted.
- **Lookup:** `OrphanSource.findReferencedKeys()`, for photos one `Photo.findMany({ s3Key: { in } })` per page. `s3Key` is unique, so this is an index probe per key without a round trip per key. A key with a row in **any** status is left alone; `PENDING` rows belong to the stale-PENDING cleanup.
- **Delete:** `DeleteObject` per orphan, at most `PHOTO_ORPHAN_RECONCILER_BATCH_SIZE` per run (default **100**), shared by all prefixes. The cap bounds the blast radius of a bad run more than the work: when it is hit the summary reports `completed: false` and the next run picks up the rest. Failed deletes count against the cap and are retried next run.
- **Safety stop:** everything is counted before the first delete, for each kind of file by itself. Next to an empty database, or one restored to an older copy, good files look orphaned. Real orphans are few: a delete removes its own files, so one is left only when S3 refused or an upload landed late. Too many of one kind log `storage.orphan_reconcile.stopped`, which alerts and names the kind. What happens then depends on the kind (`OrphanSource.policy`):
  - **Photos with their copies:** the run deletes nothing at all.
  - **Covers, avatars:** only that kind is kept. One small kind shouldn't hold up everything else.
  - **Evidence:** never deleted, not even one file. A copy can't be made again, so `storage.orphan_reconcile.kept` alerts and a person decides.

  The limits, for one kind:
  - **Up to 5 files** always go, so one left-over avatar among a handful doesn't stop the job.
  - **6 to 20 files** go when they are less than half of the kind.
  - **More than 20** go when they are also at most `PHOTO_ORPHAN_RECONCILER_MAX_SHARE_PERCENT` of the kind (default **1**) and less than half.
  - **No file in the whole bucket has a row:** always stops, even for one file.
  - **`PHOTO_ORPHAN_RECONCILER_MAX_SHARE_PERCENT=100`** switches the stop off completely, to clear real orphans; evidence still stays ([alerting.md §3](../api/docs/alerting.md#3-events-to-alert-on)).

  It doesn't catch a database restored to a copy that is a few hours old. Before any restore, switch off this job and the others that delete for good ([deployment.md](../api/docs/deployment.md#before-you-restore-a-database)).
- **Where:** only in the one environment whose database owns `AWS_S3_BUCKET`, the deployed API that wrote the rows. Every other environment that shares the bucket (local dev, compose, a second dev database) must leave it off, for `photos/` and `derived/photos/` alike.
- **Enable:** `PHOTO_ORPHAN_RECONCILER_ENABLED=true` (the three variables keep their `PHOTO_` names from
  when `photos/` was the only prefix; renaming an opt-in flag would silently switch the job off where it
  is on). Off unless set to exactly that, because the
  job decides what to delete from `AWS_S3_BUCKET` using rows in `DATABASE_URL`, and the two are only
  paired in a deployed environment. `api/docker-compose.yml` overrides `DATABASE_URL` to its own empty
  database while still loading the shared bucket credentials from `.env`, and local dev does the same,
  so an on-by-default sweep would delete another environment's live photos. The bucket has no
  versioning, so those deletes are final. Gating on `NODE_ENV` would not help: compose sets it to
  `production`.
- **IAM:** needs `s3:ListBucket` on the bucket, which Terraform already grants (`infra/photos.tf`).

Every deletion logs `storage.orphan_reconcile.deleted` with `audit: true` and the `prefix` it came from; every run ends with `storage.orphan_reconcile.completed` carrying the counts, so a quiet bucket still leaves a daily trace. (These events were named `photo.orphan_reconcile.*` while the job only walked `photos/`.)

### Why "no row" is enough to delete

A `Photo` row is inserted before its upload URL is minted (§1), so an object can only exist after its row did. When the lookup finds no row, the row was deleted afterwards, which is exactly the orphan case. The minimum age is belt and braces for clock skew and for an upload that finished moments before the scan. Every delete path (§5) removes the object right after the row, so an orphan is one S3 refused, or one left when the API stopped in between.

### Not the stale-PENDING cleanup

The two jobs start from opposite sides and stay separate services, schedulers, and config:

|             | Stale PENDING cleanup (§10)                     | Orphan reconciler (photos source)   |
| ----------- | ----------------------------------------------- | ----------------------------------- |
| Starts from | Database                                        | S3                                  |
| Finds       | `PENDING` rows older than 24h                   | objects under `photos/` with no row |
| Deletes     | S3 object, then the row                         | S3 object only                      |
| Fixes       | abandoned uploads that still count toward quota | billed bytes nobody references      |
| Ignores     | objects without rows                            | rows, whatever their status         |

They cannot fight over an object: the reconciler deletes only when no row exists, and the cleanup only touches keys whose row it has just read.

### Out of scope

S3 Inventory or Athena-based reconciliation for very large buckets, and an endpoint to trigger a run by hand.

---

## 12. Gallery close

A gallery closes at `Event.galleryClosesAt`: it opens on the event's date, or when the event is created if that date has passed, and stays open for the length the host picked ([event-quotas.md](./event-quotas.md)). From that moment uploads are refused and its photos are hidden from everyone, organizers included (`PhotoVisibilityService`, [moderation.md](./moderation.md) §5). This job then removes them. The event, its members and its cover stay. Deactivating an event (`POST /events/:eventId/deactivate`) moves its close time to the end of the next day at the latest, or to that moment when there is nothing to save, and it then closes like any other. From the moment it is deactivated uploads are refused.

- **Service:** `GalleryCloseService.closeDueGalleries()`
- **Schedule:** hourly via `GalleryCloseScheduler`, so a gallery is emptied within an hour of its close time.
- **Close pass:** open galleries whose close time has passed, longest overdue first, up to `GALLERY_CLOSE_BATCH_SIZE` (default **100**). Each is claimed with a conditional update that sets `galleryClosedAt` only while the gallery is still open and due, so a close time moved later in the meantime, or another instance closing it first, leaves it alone. The claim, the summary of what the gallery held (`GallerySummary`, [usage-numbers.md](./usage-numbers.md)) and the move of the gallery's open organizer reports to the platform (`gallery_closed`) commit in one transaction: if any of it fails, the gallery is still due and the next run retries it.
- **Sweep pass:** galleries closed earlier that still hold photos nothing holds any more, up to the same batch size: their reports were resolved since, the event's review was lifted or it was restored, an upload landed late, or a run stopped half way.
- **Removal:** every photo without an OPEN report, in an event that is neither under review nor suspended, `PENDING` slots included, `GALLERY_CLOSE_PHOTO_CHUNK_SIZE` (500) at a time: the rows are locked, checked again and deleted in one short transaction, then their objects purged (`event.gallery.photos_purged`), the order an event delete uses (§5). A photo reported since the chunk was picked stays. A run that stops half way leaves the rest to the next sweep, and an object that cannot be deleted is an orphan for §11.
- **Kept photos:** a photo with an OPEN report stays, hidden, as evidence, and every photo of an event under review or suspended stays until the platform lifts the review or restores the event ([moderation.md §7](./moderation.md#7-evidence-deletes-and-retention)). The close pass still marks such a gallery closed. Restoring a suspended event can open its gallery again ([event-quotas.md](./event-quotas.md)): the restore clears `galleryClosedAt` and `galleryEmptiedAt`, and a run that is still working on it removes nothing more. The job never closes reports, lifts reviews or restores events; once nothing holds a photo, the next sweep removes it. How long evidence may be kept is [EV-61](https://linear.app/mehrshadfb/issue/EV-61).
- **Emptied:** every run ends by marking the closed galleries that hold no photo at all (`Event.galleryEmptiedAt`), and the sweep skips those from then on, so a run costs what is left to do and not how many galleries ever closed. A gallery with a kept photo is not marked and comes back every hour until nothing holds it. A gallery is marked only once it has been closed for half an hour (`GALLERY_EMPTIED_AFTER_MS`): an upload slot is reserved while the gallery is open, in a transaction of seconds, so after that nothing can land any more. Null means "not known to be empty", so galleries closed before the column existed are marked by the first run.
- **Enable:** `GALLERY_CLOSE_ENABLED=true`. Off unless set to exactly that, for the orphan reconciler's reason (§11): the job deletes from `AWS_S3_BUCKET` for rows in `DATABASE_URL`, and a database copied from another environment would delete that environment's photos. When it is off the API warns at boot (`event.gallery_close.disabled`): closed galleries still show nothing, but their photos are never removed.

Every close logs `event.gallery.closed` with `audit: true` and what the gallery held when it closed: the plan and its version, members, READY photos and their bytes, and how many photos were removed (unfinished uploads included) and kept. The same numbers stay in the database, in `GallerySummary` ([usage-numbers.md](./usage-numbers.md)). That is the usage the paid plans' prices are set from. A sweep logs `event.gallery.swept`. A gallery that throws logs `event.gallery_close.failed` and is retried next run, and every run ends with the `event.gallery_close.run_completed` heartbeat and its totals (`closed`, `swept`, `photosRemoved`, `bytesRemoved`, `photosKept`, `failed`).

It runs on one API instance at a time, under the job lock ([alerting.md](../api/docs/alerting.md#scheduler-heartbeats)). If the lock is ever lost during a run, the claim still lets only one instance close a gallery; two sweeps of the same gallery can purge the same keys twice, which S3 accepts. The close pass finds its galleries through the `Event(galleryClosedAt, galleryClosesAt)` index, the sweep through `Event(galleryEmptiedAt, galleryClosedAt)`.
