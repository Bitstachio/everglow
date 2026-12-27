# Request keys

A phone can send a create, have it succeed, and never get the answer. If it sends it again, the API must not create a second one. So a create the app may repeat takes a `requestKey`: a random UUID the app makes for that one thing and sends again with every try.

## How it works

- **One table for every kind of create**: `RequestKey`, with the person, the `scope` (what kind of create) and the key as its primary key. Scopes are listed in `REQUEST_KEY_SCOPES` (`api/src/common/request-keys/request-keys.ts`).
- **The key is taken in the transaction that creates the thing.** `claimRequestKey` runs first and `recordRequestKeyResource` ties the key to the new row before the commit. A second request with the same key waits on the primary key: if the first commits, it gets what the first made; if the first rolls back, it creates. Two requests at once never both create.
- **A repeat gets the thing as it is now**, read from its own table by `resourceId`. No answer is stored, so a repeat never returns an old copy.
- **The details are compared.** The row keeps a SHA-256 of what was asked for. The same key with other details is refused with a 409.
- **Keys belong to the person who sent them** and go with the account (`Cascade`). Someone else's equal key is their own.
- **`resourceId` has no foreign key**, since it can point into any table. A row that is gone since reads as missing, and each create decides what that means.

## How long a key is kept

A daily job (`RequestKeyRetentionScheduler`, 06:00 UTC) deletes keys older than 90 days (`REQUEST_KEY_RETENTION_DAYS`). What they made stays. A request sent again after that counts as a new one, so the age is well past the longest time the app can still send the same key:

- **Upload keys** are saved with the upload queue on the phone and survive a restart, so a photo can wait for days. But the API takes uploads only while the gallery is open, and the longest gallery is 30 days. A suspension can add the days it took.
- **Event keys** are kept in memory only, until the app is closed.

An upload key matters for less than that. A reserved photo that never arrives is deleted within a day or so, and its key is free from then on. A photo that did arrive is recognized as a copy without its key ([uploads.md](./uploads.md#the-same-photo-twice)). If a plan gets a gallery longer than 90 days, look at this age again.

## Adding a scope

1. Add the scope to `REQUEST_KEY_SCOPES`.
2. In the create's transaction, call `claimRequestKey` before any limit check (the thing the first request made may have filled it), and `recordRequestKeyResource` after the insert.
3. Decide and test what a repeat gets when the details differ and when the thing is gone, then write it down in that create's doc.

A create that takes several keys at once, like an upload batch, uses `earlierRequestKeys` and `addRequestKeys` instead, in a transaction that first takes a lock ([advisory-lock.ts](../api/src/prisma/advisory-lock.ts)). The same request sent twice at once takes the same lock, so the second one waits and then finds the first one's keys. `forgetRequestKeys` frees keys whose row is gone.

Only creates need this. Most other writes are safe to repeat as they are: setting a value twice gives the same result, and deleting twice finds nothing the second time.

## Where it is used

| Scope          | Route                                                        | What a repeat gets                                                                                                                                                                                                       |
| -------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `UPLOAD_SLOT`  | `POST /events/:eventId/photos/upload-urls`, one key per file | The photo already reserved, its URL renewed if it ran out; a new photo when that one is gone; 409 when the key named another file or the photo is in the event ([uploads.md](./uploads.md#asking-for-upload-urls-again)) |
| `EVENT_CREATE` | `POST /events`                                               | The event, as it is now; 409 when it was deleted or the creator left it ([event-quotas.md](./event-quotas.md#sending-a-create-again))                                                                                    |

`requestKey` is a body field, not an `Idempotency-Key` header, so it is validated and typed for the app like the rest of the request.
