# Photo uploads

The chapter 08 tray is shared by the event page and the tray screen. Leaving
an event screen does not cancel its uploads. Photos keep their original
quality, format and aspect ratio, and leave without their location. The server protocol is
[Uploads](../../docs/uploads.md).

## Responsibilities

- `features/events/hooks/use-add-photos.ts`: picker, exact file sizes,
  storage preflight (room left minus photos still in the tray) and
  smallest-files-that-fit prompt.
- `features/events/api/upload-event-photos.ts`: batches of 20, four concurrent
  file PUTs, mint conflicts/rate limits, confirmation and reconciliation. A
  photo is confirmed as soon as it has landed, so the others see it and "7 of
  20" moves without waiting for its batch. One confirm runs at a time, and what
  lands meanwhile goes together in the next, so there are never more confirms
  than photos.
- `features/events/lib/upload-queue.ts`: one queue per event, subscriptions,
  bounded connection retries, cancellation and account ownership.
- `features/events/lib/upload-queue-view.ts`: pure progress, numbering and
  presentation selectors, independent of network and persistence.
- `features/events/lib/photo-location.ts`: finds the location in a photo's file
  and the bytes to write over it.
- `features/events/lib/upload-queue-storage.ts`: private retained files and
  validated versioned snapshots; keep the preceding snapshot if a write is
  interrupted. Byte progress does not rewrite snapshots. A saved photo is
  found by its name in the account's folder, not by its saved path, which iOS
  can change with an app update.
- `features/events/providers/upload-queue-provider.tsx`: authenticated-account
  restoration independent of any event screen. Auth clears the queue through
  the shared account-cleared registry, without importing feature code, and
  says why: a sign-out or an expired session.

## App lifecycle

A picked file is copied from the picker cache into
`Paths.document/upload-queue/<account>/` before sending. The queue records
reservation IDs before starting PUTs; it never persists signed URLs or
credentials. Disk-copy failure prevents enqueueing and shows an error.

The copy is as picked but for where it was taken: every member can save the
original, and it could show them someone's home. `photo-location.ts` cuts the
GPS list from the Exif and blanks GPS values in XMP, for JPEG, HEIC, PNG,
WebP and raw (DNG) files. Nothing is encoded again and the file keeps its length, so the size
measured at the pick still holds; the date, camera and rotation stay. It reads
a few kilobytes per photo. A file too damaged to read goes up as it is. The
photo in the person's library keeps its location.

`UploadTask` uses a file and explicitly selects the iOS `background` session.
The OS can continue native transfers while the app is backgrounded. Native
transfer scheduling remains under OS control; later JavaScript phases such
as another batch and confirmation can wait for the app to resume.

Each picked file gets a random `requestKey`, saved with it in the queue and
sent with every request for its upload link. When the answer to such a request
is lost, the file fails as a connection error and goes again by itself; the key
gets it the reservation the API already made
([uploads.md](../../docs/uploads.md#asking-for-upload-urls-again)), so its space
is not taken twice, even after a restart or beside photos picked since. If the
API says a key names a photo that is already on the roll, the batch is asked for
once more without keys, and confirm reports the copy. Files queued by an app
version from before keys have none and go as they always did.

After process termination, restore jobs that had started (sending, or waiting
with a reservation) as **Interrupted** with failure marks and Retry on the
event page. Do not silently declare success or immediately restart those.
Files that never got a reservation never started a PUT: they come back
**waiting** and, like connection failures, send by themselves once NetInfo
says the phone is online. Before retrying an existing reservation,
confirm its ID: READY completes it without another PUT or mint; MISSING,
MISMATCHED or NOT_FOUND permits a new reservation. A missing confirmation
response remains recoverable and never authorizes another mint. Photos
already in a fresh server list clear stale local failures.

A DUPLICATE verdict means this person already has the same bytes on the roll
([uploads.md](../../docs/uploads.md#the-same-photo-twice)). The API has
discarded the copy, so it is not a failure: the row reads "Already in the
event" with the existing frame's thumbnail and no Retry, and it leaves the tray
like a developed one, whether or not the roll could be refreshed, and is never
restored after a restart: it has no Retry or Remove, so nothing else would
clear it. The sheet adds no frame for it, and the picked copy's local file is
released at once. A DUPLICATE verdict is final even if it names no frame.

Once every photo someone picked is in the event, the event page says so for a
few seconds ("Your 3 photos are in the event."). The queue keeps the ids of
those that are in until nothing is left to send or to retry, so photos added
meanwhile and ones brought by Retry count too, one picked twice counts once, and
one deleted meanwhile doesn't count. It says nothing when one failed or can't be added, after
"Cancel the rest", over another screen, or when the event takes no more photos.

Known gap: the API releases a duplicate's slot when it answers, so if that
first confirm response is lost, the retry answers NOT_FOUND. The row then
reads "Didn't upload" with Retry, and Retry sends the file again only to be told
DUPLICATE.

Known gap ([EV-195](https://linear.app/mehrshadfb/issue/EV-195)): if iOS is
still finishing the earlier background PUT when Retry confirms, the API
answers MISSING and releases the slot, so the file is sent again and the late
object is left as an orphan. The roll still shows the photo once.

Apple cancels background transfers after a user force-quits and does not
relaunch the app for them. Resume recovery after the user opens the app.
The simulator pass checks backgrounding and process termination; it does not
prove physical-device scheduling under memory pressure, long suspension or
Android battery restrictions.

References: [Apple background sessions](<https://developer.apple.com/documentation/foundation/urlsessionconfiguration/background(withidentifier:)>),
[Apple background transfers](https://developer.apple.com/documentation/foundation/downloading-files-in-the-background),
[Android persistent work](https://developer.android.com/develop/background-work/background-tasks/persistent).
These are platform references, not claims about another app's internals.

## Offline

- Photos picked while NetInfo says the phone has no network (`isConnected`
  false) are copied into the account's tray folder as usual and stay
  **waiting**: nothing is minted, also when the connection drops while an
  earlier batch is still sending. The roll's line reads "{n} waiting · offline"
  and the tray's rows "Waiting · offline". When the connection returns, every
  tray with waiting files runs through the same `run` and `uploadEventPhotos`
  path, earliest pick first (`pickedAt`), so photos land in the order they
  were picked. Files that didn't upload because the connection dropped go again
  with them.
- A network the phone hasn't vouched for (`isInternetReachable` false) is
  still tried. That reading is often wrong on Wi-Fi the OS hasn't validated,
  and going by it would keep photos from being sent at all. When it turns
  true, what didn't upload goes again.
- Retry while offline puts files back in the queue instead of failing them
  again.
- What may wait offline is capped across all rolls at
  `OFFLINE_QUEUE_LIMIT` (200 files or 2 GB of local copies). Past it, the
  pick is refused with "The upload queue is full. Let what’s waiting go first." and
  nothing is copied. Online picks are bounded by the roll's room instead.
- Once online, the usual refusals apply: a closed roll gives the closed-roll
  message and doesn't retry; a full roll keeps its "no space" rows. A roll
  that won't take the person's photos anymore drops its tray, as leaving it
  does: they were taken off it (mint and confirm answer the bare 403
  `FORBIDDEN` to someone with no access to the event), made a viewer
  (`VIEWER_CANNOT_UPLOAD`), or it is gone (404 `NOT_FOUND`). Retry couldn't
  change any of these, so there's no row to act on: an alert from
  `UploadQueueProvider` says once how many photos weren't added and that
  they're still on their phone, wherever the person is in the app. Leaving a roll
  yourself says nothing. A 404 without the API's code came from
  something in between and is a refusal with Retry, so it never drops a tray.
- The room check uses the roll as last loaded, minus what the tray already
  holds; the API stays the authority when the files are minted.

## Screen

The screen stays on while photos upload, are picked and copied into the app,
save to the phone or are prepared for sharing (`lib/keep-screen-on.ts`): a
locked phone pauses the app, and only the PUTs already started go on. It can
turn off again when the work ends, fails or is stopped, while photos wait for
Retry, and in all of this work while the phone is offline: iOS keeps a started
PUT waiting for the connection instead of failing it. Once back online, the
work holds the screen again. iOS downloads iCloud photos before the picker
answers, so there it also stays on while the picker is open.

## Failures and cancellation

- An open event's card, on Home and on New event's limit page, says "20 photos
  not uploaded" while photos need attention or wait for a connection. It says
  nothing while they upload, and nothing on a closed event, whose page has no
  uploads to open.
- Each tray row shows a small square film thumbnail with Developed, Developing
  or why it didn't upload on the right (`docs/voice.md`). The tray is a
  `FlatList`, so only rows on screen mount; a local file is decoded at the
  row's size, and a completed row uses the roll's thumbnail through
  `RetryingPhoto` under the same `photo:<id>:thumbnail` cache key as the sheet. Retry/Remove sit beside the matching photo.
  Filenames remain only in accessibility labels; frame numbers and the separate
  preview strip are omitted. Completed rows use server thumbnails when available,
  never the remote original. Hidden galleries expose no tray thumbnails.
- Active uploads show a filling bar from native byte progress instead of an MB
  counter. Only a new whole percent updates the tray, and byte progress never
  rewrites the snapshot. Progress re-renders only the file it belongs to:
  `useUploadQueue` reports state changes, `useUploadProgress` follows one file's bytes. A full bar reads Finishing until server confirmation
  changes the row to Developed. The roll's entire tray banner opens the tray, including its status
  text, icon, label and padding; it is one accessible button.
- While the tray is focused, completed rows keep their position and show success
  after the queue refreshes or reconciles with the server. This visit's history
  lives only in memory and is discarded on navigation away, including a back
  gesture. The next visit shows new uploads and any remaining failed or pending
  jobs. Leaving never cancels uploads or deletes photos from the roll.
- Failed or rejected uploads keep a Tray button with an attention icon on the
  roll, including while other files send. The button opens their rows; recoverable
  failures offer Retry inside the tray. Closed/full/rejected files keep their
  reason and removal controls instead of offering a retry that cannot succeed.
- Each recoverable failure has its own Retry action alongside the tray's bulk
  Retry, the page's main button. Every failed row can be removed without deleting a server photo.
  A picked photo whose size cannot be read stays as an unavailable-file row,
  including after restart; it never mints a slot or blocks other picked files.
- Connection failures stay on the sheet with Retry. While online, retry after
  1, 3 and 10 seconds, then leave the failure visible. A photo that lands
  starts that count over for the next one that drops. Reconnection retries
  connection failures. Refused files and interrupted jobs require manual Retry.
- An upload link lasts an hour from its mint, and a batch's later files can
  reach their turn after it ran out (a slow network, or the app in the
  background, where JS doesn't start new PUTs). Such a file sends nothing and
  goes back to waiting with its reservation; the next pass confirms it, which
  releases the empty slot, and mints a fresh link. The hour is read on the
  phone's clock, by the mint response's Date header, so a phone whose clock
  is wrong doesn't take a fresh link for a dead one. Without that header the
  check is left to storage, which refuses a link that has really run out.
- A 429 honors Retry-After up to three waits per batch; Cancel interrupts the
  timer. A reservation conflict retries once. Confirm retries its same IDs once.
- Closed and full galleries have distinct outcomes; never retry a closed roll.
  Rejected videos/oversize files and unavailable local files can be removed.
- Cancel stops native PUTs, drops waiting files and removes pending connection
  retries so reconnecting cannot restart cancelled work. Landed files can still be
  confirmed. Pending reservations not confirmed rely on the API cleanup window
  described in the shared protocol; a lost mint response has the same limit.
- Sign-out and account deletion abort upload and API work, remove private local
  queue storage and reject callbacks from the previous run. The next account
  cannot inherit it. The sign-out slip, Delete account and the suspended screen
  say how many photos that drops (`useUnsentPhotoCount`).
- An expired session aborts the same work in memory but keeps the account's
  queue and files on disk, scoped to it. When the same account signs back in,
  its unfinished photos return as interrupted with Retry.
- A failed gallery refresh retains confirmed local frames. A displayed remote
  thumbnail releases its local copy; cancellation/removal also releases copies.
  Restoration reclaims unreferenced files. Closed/suspended/upcoming galleries
  expose neither remote nor local photo previews in the tray.

## Verification

Unit tests cover batching, cancellation, reconciliation without duplicate
mints, bounded retries, interrupted/corrupt snapshots and account isolation.
Screen integration tests cover chapter 08 outcomes, recovery controls and
hidden-gallery privacy. Native verification uses disposable synthetic files
and a local QA event, then removes the event and its objects. A temporary QA
route is used only during native checks and is removed before committing.
