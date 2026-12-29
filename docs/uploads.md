# Uploads — the shared protocol

Event photos, profile avatars and event covers all upload the same way. The API never sees the bytes: it decides whether the upload is allowed, records what it needs, and hands the client a short-lived, narrowly scoped S3 URL. This page is the one place that describes the protocol; [photos-architecture.md](./photos-architecture.md) and [image-uploads.md](./image-uploads.md) cover what is specific to each kind.

## The three steps

1. **Mint.** The client posts the file's `contentType` and `sizeBytes` (a batch of them for photos). The API authorizes the caller for that target, applies the kind's limits, and returns one `uploadUrl` per file plus an `expiresAt`. The URL is signed for one key, the declared type and the declared length. Keys are always derived on the server from the caller's or the event's id, never taken from the client.
2. **Upload.** The client PUTs the bytes to `uploadUrl` with the same `Content-Type` and `Content-Length` it declared, and `If-None-Match: *`. This goes straight to S3. After `expiresAt` the URL is refused and the client mints again.
3. **Confirm.** The client tells the API the upload is done. The API asks S3 whether the object exists and matches what was declared, then makes it live. For event photos it also reads the object once and records its SHA-256 (below). Confirm is idempotent, so a lost response is safe to retry.

S3 is guaranteed to reject a PUT whose `Content-Type` differs from the signed one. Whether it enforces a signed `Content-Length` on a PUT has not been verified against the bucket, and public reports say it does not, so the API never relies on it: confirm compares the real size and discards a mismatch. It also discards a file stored with a `Content-Encoding`, which the app never sends. The documented way to make S3 itself enforce a size is a presigned POST with a `content-length-range` policy; switching to it would touch only the signing code.

### Each key is written once

The URL is signed with `If-None-Match: *`, an S3 conditional write ([EV-201](https://linear.app/mehrshadfb/issue/EV-201) and the auth review). S3 writes the key only if it holds no object yet. Without it, anyone holding the URL could replace a photo, cover or avatar after it was confirmed, for as long as the URL lived (an hour for photos): confirm's checks, the hash and the evidence would all describe bytes that were no longer there.

- The header is signed, so a PUT without it fails the signature with 403. Every client must send it.
- A second PUT to the same key gets **412 Precondition Failed**. To the client that means an earlier attempt already landed the bytes (a retry after a lost response), so it goes on to confirm, which checks what is stored.
- Two PUTs racing for the same key: one wins, the other gets 409 `ConditionalRequestConflict`; the client retries the PUT, gets 412, and confirms.
- A key emptied by a rejected confirm (`MISMATCHED`) can be written again, but its slot is gone, so nothing can confirm it; the orphan reconciler removes it.

### Asking for upload URLs again

A phone that asks for upload URLs and never gets the answer can't tell whether its photos were reserved. So each entry of `files` takes an optional `requestKey`, a UUID the app makes for that one file and repeats when it asks again:

- **The same key and the same file** (event, type and size) get the photo already reserved: the same `photoId`, the same key in S3, and a URL that ends when the first one would have. Nothing is reserved again, so a repeat works even when the batch filled the gallery. Two such requests at once reserve once.
- **The URL has run out:** the same `PENDING` photo is renewed, with a full new URL to the same storage key. Its space counts once, and bytes that did land on that key stay with their photo. The hourly cleanup counts the photo's age from the renewal.
- **The slot was released** (refused at confirm, or swept): the key is free again and reserves a new photo.
- **The key names another file, or a photo that is already `READY`:** 409 `UPLOAD_REQUEST_KEY_USED`, and nothing of the request is reserved. The same key twice in one request is a 400.
- **Keys belong to the person who sent them**, and a file without a key is reserved every time, as before. Old app versions send none.

The key is per file, not per request, because the app's queue doesn't send the same batch twice: photos picked or removed between two tries change it. The keys are in the shared `RequestKey` table, under the scope `UPLOAD_SLOT` ([request-keys.md](./request-keys.md)), saved in the same transaction as the photos they reserve. A key whose photo is gone points at nothing and is replaced when it is used again. Keys go with the account, and are deleted after 90 days ([request-keys.md](./request-keys.md#how-long-a-key-is-kept)).

### The photo's hash

Confirm streams each verified photo original from S3 once through SHA-256 and stores it on `Photo.sha256`, a few photos at a time (`PHOTO_HASH_CONCURRENCY`), each read bounded by `PHOTO_HASH_TIMEOUT_MS`. The hash finds identical copies of a removed intimate image or child-safety image ([moderation.md §7](./moderation.md#intimate-images-the-take-it-down-act), [child safety](./moderation.md#child-safety)). A read that fails or times out never fails the confirm: the photo goes live without a hash, and the hourly backfill job hashes it. The hashing itself costs about 1 ms for a 3 MB photo and 8 ms for 25 MB on the CPU; the read from S3 is most of the cost, roughly the time to download the photo inside the region.

If any photo in a confirm has the bytes of an intimate image or child-safety image the platform removed, the whole confirm answers 422 `PHOTO_REJECTED_MATCHES_REMOVED_IMAGE`. Both kinds get the same code and message, so the answer never says which one matched. Those uploads are deleted with their renditions and their slots released. Nothing else changes: the other photos stay `PENDING`, so the client confirms the same ids again, gets their verdicts, and the refused ones answer `NOT_FOUND`. The app says only that the photo can't be added.

Avatars and event covers are hashed and refused in the same way, one image at a time ([image-uploads.md](./image-uploads.md#2-the-flow-is-stateless)).

### The same photo twice

One person can't add the same file to the same event twice ([EV-240](https://linear.app/mehrshadfb/issue/EV-240)). After the removed-image check passes, a verified photo whose hash matches one of the caller's own `READY` photos in the event is not made `READY`. Its verdict is `DUPLICATE`, and `existingPhotoId` names the photo already there. Within one confirm, identical files keep the first by the order of `photoIds`, and later ones point at it. The duplicate's slot is released in the same transaction that makes the others `READY`, so its storage returns at once and no later confirm of that id can make it `READY`; its original and renditions are deleted right after. If that S3 delete fails, the object has no row left: `photo.upload_refused.object_retained` names it, and the orphan reconciler removes it. Once released, its id answers `NOT_FOUND`.

- Only the same uploader counts. Another member's copy of the same file is theirs, and deleting one never touches the other.
- `existingPhotoId` is there only when the caller can open that photo. When a report hides it from its uploader ([moderation.md §5](./moderation.md#5-hiding-reported-photos)), or the gallery shows no photos, the verdict is `DUPLICATE` alone: the id would lead to a 404, and accepting the copy would bring the hidden image back under an id the report doesn't cover. The answer doesn't say why the id is missing. Visibility is looked up once per confirm, after the lock is released, and only when the confirm found a copy.
- A photo without a hash (still `PENDING`, or hashing failed at confirm) never counts on either side. The backfill can later give two `READY` photos the same hash. Both stay, since a background job should not delete a photo people have already seen, and `photo.hash_backfill.copies_kept` logs their ids, so we can tell how often it happens.
- A deleted photo has no row, so the same file can be added again after it is deleted.
- iOS can export one picture as different bytes on different picks (HEIC to JPEG, edits), so this catches most double-adds, not all. The bytes are already uploaded by the time confirm knows.

Two confirms of the same bytes at once can't both win. The READY flip runs in a transaction that first takes an advisory lock on the uploader and the event (`photo-copies:<eventId>:<uploaderId>`), whether or not anything was hashed, then locks the request's rows and reads them again, looks for copies, and writes (`settleCopiesInTheEvent`, `api/src/photos/photo-copies.ts`). A second confirm waits for the first to commit and goes by what it left: a photo of the request that a concurrent confirm has already made `READY` is kept, whatever hash that confirm gave it, and is never deleted as a copy. A slot cancelled or swept while its photo was being verified answers `NOT_FOUND` and doesn't count as the first of its bytes, so the next identical pick is the one kept. A unique index on `(eventId, addedById, sha256)` was rejected: existing duplicates would block it, and the hash backfill would fail on true copies it hashes late. `api/test/db/photo-copies.db.spec.ts` checks the race against Postgres.

## What differs per kind

|                             | Event photos                                                                                                                          | Avatar                                                   | Event cover                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------- |
| Mint                        | `POST /events/:eventId/photos/upload-urls`                                                                                            | `POST /users/me/avatar/upload-url`                       | `POST /events/:eventId/cover/upload-url`                        |
| Who may call it             | event organizer or participant                                                                                                        | the user, once onboarded                                 | event organizer                                                 |
| Batch                       | up to 20 files                                                                                                                        | one                                                      | one                                                             |
| Limits                      | 25 MB; JPEG, PNG, WebP, HEIC, HEIF                                                                                                    | 5 MB; JPEG, PNG, WebP                                    | 5 MB; JPEG, PNG, WebP                                           |
| Counts toward gallery limit | yes, from mint                                                                                                                        | no                                                       | no                                                              |
| Written at mint             | one `PENDING` `Photo` row per file                                                                                                    | nothing                                                  | nothing                                                         |
| Mint response               | `[{ photoId, uploadUrl, expiresAt }]`                                                                                                 | `{ uploadId, uploadUrl, expiresAt }`                     | `{ uploadId, uploadUrl, expiresAt }`                            |
| URL lifetime                | 1 hour                                                                                                                                | 15 minutes                                               | 15 minutes                                                      |
| Confirm                     | `POST /events/:eventId/photos/confirm` with `photoIds`, per-id verdict `READY` / `MISSING` / `MISMATCHED` / `NOT_FOUND` / `DUPLICATE` | `PUT /users/me/avatar` with `uploadId`, returns the user | `PUT /events/:eventId/cover` with `uploadId`, returns the event |
| On a bad object at confirm  | slot released, quota returned (a duplicate too)                                                                                       | object discarded, 422                                    | object discarded, 422                                           |
| Abandoned upload            | pending row swept (75 min without an object, 24 h with one)                                                                           | orphan object reconciled after 2 h                       | orphan object reconciled after 2 h                              |
| Rate limit tier             | `uploads`                                                                                                                             | `uploads`                                                | `uploads`                                                       |

Why the ids differ: a `photoId` is a real resource the client reads and deletes later, so the row exists from mint. An `uploadId` is a one-time ticket; nothing exists until confirm sets the key on the profile or the event.

## Error codes

Failures that a client should branch on carry a stable `code` in the error envelope:

| Code                                   | Status | Kind          | Meaning                                                                 |
| -------------------------------------- | ------ | ------------- | ----------------------------------------------------------------------- |
| `EVENT_STORAGE_LIMIT_REACHED`          | 403    | photos        | the batch would take the gallery past its storage limit                 |
| `EVENT_GALLERY_CLOSED`                 | 403    | photos        | the event's gallery has closed                                          |
| `STORAGE_RESERVATION_CONFLICT`         | 409    | photos        | too many batches at once, so this one's turn didn't come in time; retry |
| `UPLOAD_REQUEST_KEY_USED`              | 409    | photos        | a `requestKey` names another file or a photo already in an event        |
| `IMAGE_UNSUPPORTED_CONTENT_TYPE`       | 400    | avatar, cover | type not in the image allowlist                                         |
| `IMAGE_INVALID_SIZE`                   | 400    | avatar, cover | size not a whole number between 1 and the image maximum                 |
| `IMAGE_UPLOAD_NOT_FOUND`               | 404    | avatar, cover | confirm before the object landed                                        |
| `IMAGE_UPLOAD_EXPIRED`                 | 422    | avatar, cover | object older than the confirm window; discarded                         |
| `IMAGE_UPLOAD_REJECTED`                | 422    | avatar, cover | object of the wrong type, size or encoding; discarded                   |
| `PHOTO_REJECTED_MATCHES_REMOVED_IMAGE` | 422    | photos        | the bytes of a removed intimate image; discarded, the rest left pending |
| `RATE_LIMIT_EXCEEDED`                  | 429    | all           | see [rate-limiting.md](./rate-limiting.md)                              |

Photo confirm reports problems per id in its response body instead of failing the request. Its one code is `PHOTO_REJECTED_MATCHES_REMOVED_IMAGE`, which fails the request on purpose: it says nothing about which photo or why. Request-shape errors (an unknown field, a size above the maximum in the DTO) are plain 400 validation errors without a code.
