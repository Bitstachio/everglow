# API test decisions

The product and design decisions that the API test plan ([EV-304](https://linear.app/mehrshadfb/issue/EV-304)) turned up, one per question, each with the options, their cost and a recommendation. They come from the events, photos, guards, moderation, users, auth and notifications test stacks.

20 decisions. All are made: 3 have shipped, 16 are built in open PRs, and 1 needs no change. Each decision below says what was chosen; the question and options are kept as they were written.

Checked on 2026-12-18 against `main` at `32c6c89` and these open PR heads: #516 `098628e`, #518 `45ab717`, #520 `fe60597`, #550 `ee0e48d`, #553 `07628f3`, #564 `7612563`, #566 `1ff8b5a`. Merged since the first check on 2026-12-17: #534, #536, #538, #540, #556 and #558 to #563. The decisions and their fix PRs were added later the same day. Paths are under `api/src/` unless they start with `api/`, `docs/` or `mobile/`.

Sources: the API test plan and its bug backlog, and the PR bodies. Ids such as `AE-10`, `AU-7`, `BUG-033` and `FEAT-005` are backlog ids; the `// Known bug` comments in the specs use the same ones.

## Summary

| Id  | Question                                                                                                     | Recommendation                           | Status                   |
| --- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------- | ------------------------ |
| E1  | Ship #516's OpenAPI change (3 routes documented as 201) and the regenerated mobile types?                    | Yes, ship as is                          | Settled: shipped in #516 |
| E2  | Accept `+05:00` and `europe/berlin` as an event's time zone? (AE-10)                                         | Refuse offsets, store the canonical name | Decided: #584            |
| E3  | Can an organizer delete a suspended event? (AE-8)                                                            | No, answer 403 as the docs say           | Decided: #597            |
| E4  | When one gallery's "gallery opened" push fails, should the pass carry on with the rest?                      | Yes, log and carry on                    | Decided: #596            |
| P1  | Is it fine that the photo list now refuses date-only filters such as `2026-03-01`? (AP-1, #536)              | Yes                                      | Settled: shipped in #536 |
| P2  | What does a re-upload answer when the uploader's first copy is hidden from them by a report? (BUG-033)       | "Already in the event", no link          | Decided: #587            |
| P3  | Should the hash backfill remove a second copy it finds later? (BUG-033)                                      | No, keep both and log it                 | Decided: #587            |
| M1  | Does dismissing one report on a photo close a child-safety or intimate-image report on it? (BUG-013)         | No, those stay open                      | Decided: #586            |
| M2  | When should organizers get "report to check" again after a report was settled? (BUG-011)                     | One push per round of reports            | Decided: #586            |
| M3  | Suspending a sole organizer's account suspends their event: should that also close the event's open reports? | No: judge each report on its own         | No change                |
| M4  | A moderation push that fails to queue is logged and lost. Acceptable?                                        | No, queue it in the report's transaction | Built in #603            |
| M5  | Should the daily job retry a failed intimate-image evidence discard?                                         | Yes                                      | Decided: #550            |
| M6  | Lock the remaining scheduled jobs against running twice? (BUG-024 rest)                                      | Yes, before the jobs are turned on       | Decided: #590            |
| U1  | Must a name contain more than spaces? (AU-7, #556)                                                           | Yes                                      | Settled: shipped in #556 |
| U2  | How much of a large account's photo move runs inside `DELETE /users/me`? (BUG-014)                           | One batch; the reconciler does the rest  | Decided: #594            |
| U3  | A retried delete after the account is gone gets 401; docs say 204. Which wins? (BUG-037)                     | Change the docs to 401                   | Decided: #592, #593      |
| U4  | Close a one-line gap in the error filter's catalogue lookup (`'constructor'`)?                               | Yes, ride along in a fix PR              | Decided: #595            |
| A1  | If Auth0's key set ever has no key ids, sign everyone out (401) or answer 503?                               | 503 and keep the last good set           | Decided: #595            |
| N1  | Should a "report to check" push queued before an organizer was demoted still reach them?                     | No, check the role when sending          | Decided: #589            |
| X1  | Run the Postgres race tests (`pnpm test:db`) in CI?                                                          | Yes                                      | Built in #600            |

---

## Events

### E1 · #516 documents 201 on three routes and regenerates the mobile client

- **Status:** settled. #516 merged on 2026-12-18 with the 201s documented, as A.
- **Question:** should #516 change the published API description so three routes say "201 Created", which is what they already answer?
- **Today:** `POST /events/join`, `POST /events/:eventId/regenerate-url` and `POST /events/:eventId/invites/:accessLevel/regenerate` answer 201, but `api/openapi/openapi.json` says 200. #516 fixes the docs. Its diff against #515 is 5 files: `openapi.json` (6 lines), `mobile/lib/api/generated/types.gen.ts` (6 lines), the controller, the service and the spec. No app code reads those response keys. The mobile checks pass. The runtime status does not change.
- **Options:**
  - A. Ship as is. Cost: none at runtime; one contract diff to read.
  - B. Make the routes answer 200 with `@HttpCode(200)`. Cost: a real runtime change for every client, with no benefit.
  - C. Drop the docs half and keep only the list-invites fix. Cost: the contract stays wrong and AE-7's test has to be deleted.
- **Recommendation:** A. The docs now match what the server has always done, and the regenerated client is in the same PR, as the repo rule asks.
- **Affects:** #516 (fixes AE-7 and BUG-034). It needs this decision approved to merge.

### E2 · AE-10: which time-zone strings the API accepts

- **Status:** decided as A. #584 refuses offsets and stores the canonical spelling.
- **Question:** should an event's time zone accept only real zone names like `Europe/Berlin`, or also a UTC offset like `+05:00` and wrong case like `europe/berlin`?
- **Today:** `isIanaTimeZone` (`plans/gallery-schedule.ts:13-20` on main) only asks `Intl`, which accepts offsets and any case. The value is stored as sent. An offset has no daylight-saving time, so the gallery runs an hour off for half the year. A lowercase name makes a later edit with the correct spelling look like a zone change, and once the gallery is open that edit gets 403 `EVENT_SCHEDULE_LOCKED`. The app sends the device's zone name (`mobile/features/events/lib/new-event.ts:12`), so only other clients hit this.
- **Options:**
  - A. Refuse offsets and store the canonical spelling (`resolvedOptions().timeZone`). Cost: S. Rows already stored stay as they are unless backfilled.
  - B. Refuse anything not spelled exactly as in the database. Cost: S. A client that lowercases zones breaks instead of being corrected.
  - C. Keep today's rule. Cost: offsets keep ignoring daylight-saving time, and the lowercase edit refusal stays.
- **Recommendation:** A. It removes the daylight-saving trap and keeps working for clients that send a real zone in the wrong case.
- **Affects:** #518 `plans/gallery-schedule.spec.ts:34` `it.failing` "refuses a UTC offset and a zone name in the wrong letter case". It flips to `it` with the fix. With B the test passes as written. With A, the lowercase half of the test needs to expect the canonical name to be stored.

### E3 · AE-8: deleting a suspended event

- **Status:** decided as A. #597 answers 403 `EVENT_SUSPENDED`.
- **Question:** once the platform suspends an event, can its organizer still delete it?
- **Today:** `EventsService.delete` (`events/events.service.ts:808` on main) never reads `suspendedAt`. Suspending closes the reports about the event itself. Once the event is deactivated and has no other OPEN report or review, the organizer can delete it, and its photos are purged. `docs/moderation.md:616` says a suspended event is read-only, with reading bans and deactivating as the only organizer exceptions. Deactivating already frees the host's event slot.
- **Options:**
  - A. Refuse with 403 `EVENT_SUSPENDED`, as the docs say. Cost: S, one check. The event stays until the platform restores or deletes it.
  - B. Allow it and change the docs. Cost: a doc edit. The organizer can erase an event the platform acted on.
- **Recommendation:** A. It matches the documented rule, and the organizer loses nothing because deactivating already frees their slot.
- **Affects:** `events/events.service.spec.ts:2403` on main, `it.failing` "refuses to delete a suspended event with 403 EVENT_SUSPENDED". #541 leaves this case out of its suspended-event table for that reason.

### E4 · One failing gallery stops the "gallery opened" pass

- **Status:** decided as A. #596 logs the event and carries on.
- **Question:** when sending "gallery opened" fails for one event, should the job skip it and carry on with the others?
- **Today:** `notifyOpenedGalleries` (`events/gallery-open-notify.service.ts` on #520) loops with no per-event `try/catch`. One event that keeps failing stops the pass for the events after it. The pass runs every 5 minutes and looks back 24 hours, so an event still missed after a day never gets the push. #519 pins today's behaviour: "lets a failed notify fail the pass, leaving the remaining events to the next run" (`gallery-open-notify.service.spec.ts:117`).
- **Options:**
  - A. Log that event and carry on, as #534 does for the closing reminders (AP-7). Cost: S, plus rewriting that one test.
  - B. Keep today's behaviour. Cost: none, but one bad event can block everyone else's push for a day.
- **Recommendation:** A. It matches the reminder job, and only the broken event misses out.
- **Affects:** #519's passing test that pins today's behaviour. No `it.failing` test.

## Photos

### P1 · AP-1: date-only filters on the photo list

- **Status:** settled. The code shipped in #536 (merged 2026-12-18, with #538 on top of it), and that merge settles the decision as A.
- **Question:** is it fine that `GET /events/:eventId/photos` now refuses a filter date with no time, such as `createdAfter=2026-03-01`?
- **Before #536:** `@IsDateString()` accepts date-only values. It also accepts `2026-W10` (then 500) and `2026-02-30` (silently 2 March). #536 switches to `@IsRFC3339()` plus strict ISO 8601, which fixes both bugs and also refuses date-only values with 400. The OpenAPI spec already says `date-time`. The app has sent full `toISOString()` instants since #384 (`mobile/features/events/lib/gallery-filters.ts:38-52`, `mobile/features/events/api/gallery.ts:28-33`). No other client in the repo calls the route.
- **Options:**
  - A. Ship #536 as is. Cost: any outside client that sends a bare date gets 400.
  - B. Also accept date-only values, read as midnight UTC. Cost: S, a custom validator, and a format the spec does not document.
- **Recommendation:** A. It matches the documented contract, and no known client sends date-only values.
- **Affects:** #536 (fixes AP-1 and AP-2) and #538, which was stacked on it; both merged. #536 added a test that pins the 400 for date-only values.

### P2 · BUG-033: re-upload of a copy that a report hides from the uploader

- **Status:** decided as C. #587 leaves `existingPhotoId` out when the uploader can't open that photo.
- **Question:** someone re-uploads a photo they already posted, but another member's serious report hides the first copy from them. What should the app say?
- **Today:** confirm compares against all of the uploader's `READY` photos, hidden ones included (`photos/photos.service.ts:318-337` on main). It answers `DUPLICATE` with `existingPhotoId` pointing at a photo that gives the uploader 404, and deletes the new upload.
- **Options:**
  - A. Accept the new copy (`READY`). Cost: an image a serious report just hid comes back under a new id that the report does not cover.
  - B. Keep today's answer. Cost: the link leads to a 404.
  - C. Answer `DUPLICATE` without `existingPhotoId`. Cost: S, one visibility check. The app already handles it: `existingPhotoId` is optional in the DTO, and the upload queue's `inEvent` status takes `photoId?: string` (`mobile/features/events/api/upload-event-photos.ts:73`).
- **Recommendation:** C. The photo stays hidden, nothing leaks, and the app needs no change.
- **Affects:** `photos/photos.service.spec.ts:940` on main (from #538), `it.failing`. It passes as written with C.

### P3 · BUG-033: copies confirmed without a hash

- **Status:** decided as A. #587 keeps both copies and logs `photo.hash_backfill.copies_kept`.
- **Question:** when the background job adds the missing fingerprint to a photo and finds the same photo was posted earlier, should it delete the later copy?
- **Today:** if reading the fingerprint takes over 20 s at confirm, the photo becomes `READY` without the duplicate check. The backfill (`photos/photo-hash-backfill.service.ts:44-64`) adds the hash later and never compares, so the uploader keeps 2 copies. This is rare.
- **Options:**
  - A. Keep both, and log when the backfill finds a pair. Cost: S for the log. Delete the test.
  - B. The backfill deletes the later copy. Cost: M. It deletes a photo the user has already seen, so it needs the same report and evidence handling as a manual delete.
  - C. Flag the later copy for the app. Cost: a new field plus client work, the most expensive option for a rare case.
- **Recommendation:** A. Move to B if the log shows that it happens.
- **Affects:** `photos/photo-hash-backfill.service.spec.ts:149` on main (from #538), `it.failing`. It is deleted with A and flips with B.

## Guards and fixtures

No decisions. #420, #425, #541 and #542 add no `it.failing` tests and found no bug. The related suspended-event delete is E3.

## Moderation

### M1 · BUG-013: what a platform dismissal closes

- **Status:** decided as B, and the two serious reasons don't close each other either: dismissing a child-safety report leaves an intimate-image report open. Built in #586.
- **Question:** when a moderator dismisses one report on a photo (for example spam), should a separate child-safety or intimate-image report on the same photo close too?
- **Today:** a platform `DISMISS` closes every OPEN report on the photo (`sameTargetWhere`, `moderation/reports.service.ts:848` on #553), and `docs/moderation.md` documents it. An intimate-image takedown request then closes with no decision, and its 36-hour and 48-hour alerts stop. The TAKE IT DOWN Act gives 48 hours to act on such a request.
- **Options:**
  - A. Keep today's rule. Cost: a takedown request can close unread. Delete the test.
  - B. Dismissing an ordinary report leaves child-safety and intimate-image reports open. Dismissing one of those still closes the ordinary ones. Cost: S, one extra condition. The photo stays hidden while the serious report is open.
  - C. A dismissal closes only the report acted on. Cost: S, but moderators click once per report, and organizer queues fill up the same way.
- **Recommendation:** B. It closes a legal-deadline gap with a small change and keeps one-click dismissal for spam.
- **Affects:** #545 `moderation/reports.service.spec.ts:2187` `it.failing`. It passes as written with B. Update `docs/moderation.md` with the fix.

### M2 · BUG-011: how often organizers get "report to check"

- **Status:** decided as B, for `REPORT_TO_CHECK` and `PHOTO_HIDDEN`. Built in #586.
- **Question:** after a report on a photo or member has been dealt with, should a new report on the same target notify the organizers again?
- **Today:** the dedupe key is event + target + user (`notifications/notification-catalogue.ts:169`), and outbox rows are kept 90 days. A new report on the same target within 90 days sends no push. Organizers only see it if they open the reports screen, and after 24 hours it moves to the platform without them ever being asked. `PHOTO_HIDDEN` (`:180`) has the same lifetime-wide key.
- **Options:**
  - A. One push per report. Cost: S. Three reports in a minute give three pushes.
  - B. One push per round: the first OPEN report on a target pings, and nothing more until that round is settled. Cost: S, one `findFirst` for the round's oldest OPEN report, used in the key.
  - C. At most one push per target per day. Cost: S. A second round on the same day is silent.
- **Recommendation:** B, with the same rule for `PHOTO_HIDDEN`. It fixes the silent second round and keeps one push for a burst of reports.
- **Affects:** #428 `moderation/reports.service.spec.ts:765` `it.failing`. It flips with A or B, and B needs a `report.findFirst` stub. Best done in the same PR as M4, because it touches the same functions.

### M3 · Suspending a sole organizer's account leaves their event's reports open

- **Status:** decided as B: the reports stay open. Suspending an account is a verdict on the person, not on what each report says about the event. For the same reason, suspending an event now leaves an intimate-image report on its cover open for its own verdict (#546).
- **Question:** when the platform suspends an account and that also suspends the account's events (it is their only organizer), should the open reports about those events close, as they do when an event is suspended directly?
- **Today:** `suspendUser` (`moderation/platform/platform-enforcement.service.ts:195-232` on #553) closes the OPEN member reports about the person as `ACCOUNT_SUSPENDED` and sets `suspendedAt` on the events they organize alone. Those events' OPEN reports about the event itself stay open. `suspendEvent` (`:43-71`) closes them as `EVENT_SUSPENDED` and discards their intimate-image evidence. #545 pins today's behaviour: "leaves the OPEN event reports of an event suspended with its sole organizer's account" (`platform-enforcement.service.spec.ts:238`).
- **Options:**
  - A. Close them as `EVENT_SUSPENDED` in the same transaction, then discard evidence as `suspendEvent` does. Cost: S, shared with `suspendEvent`. Rewrite one test.
  - B. Keep them open so the platform judges each one. Cost: they stay in the queue and raise stale-report alerts, and an open report blocks deleting the event later.
- **Recommendation:** A. The same outcome (a suspended event) should leave the same report state, whichever route caused it.
- **Affects:** #545's passing test that pins today's behaviour.

### M4 · A moderation push that fails to queue is lost

- **Status:** decided as B. Built in #603, which also moves the hide threshold and the event's review into the report's transaction, so the "photo hidden" push can't be lost either.
- **Question:** if saving a report succeeds but queueing its push fails, is it fine that organizers are never told?
- **Today (with #544):** report and verdict pushes are queued after the commit with `notifyNow`, a second transaction (`moderation/reports.service.ts:1092-1137` on #553). If that step fails, `afterCommit` logs `report.notify_failed` and the request still succeeds, but nothing retries it. Delivery after queueing already retries. `docs/notifications.md` §3 and `notifications/notifications.service.ts:9-19` describe queueing inside the caller's transaction, so a push "exists exactly when the change it is about committed".
- **Options:**
  - A. Accept the loss and add an alarm on `report.notify_failed`. Cost: an alarm rule.
  - B. Queue the pushes inside the report or verdict transaction, then `kick()` after the commit. Cost: S–M for 4 call sites. A failure to queue then fails the request, and the retry works.
  - C. A job that retries failed queues. Cost: M, and it needs a marker for what was missed.
- **Recommendation:** B. It is the documented pattern, and the queue and the report share one database, so the two rarely fail apart.
- **Affects:** no `it.failing` test. #544's tests that expect `report.notify_failed` would be rewritten.

### M5 · A failed intimate-image evidence discard is never retried

- **Status:** decided as B. Built in #550. #598 and #599 close two more ways an image's copies could stay up.
- **Question:** if deleting the evidence copy of an intimate image fails after the verdict, should the daily job try again?
- **Today:** #544 logs the failure (`report.evidence.copy_failed`) and the verdict stands. #550's daily query only retries reports with `holdUntil <= now` (`moderation/evidence/evidence.service.ts:240-258` on #550), so a report that never had a hold is not retried. The copy then stays until the yearly purge, while `docs/moderation.md` §7 says only the hash is kept.
- **Options:**
  - A. Leave it. Cost: a rare copy is kept for up to a year against the policy.
  - B. Add a branch to #550's query for actioned intimate-image reports with no hold and a key still set. Cost: S.
- **Recommendation:** B. It is one more `OR` branch in a query that already handles this case for lapsed holds.
- **Affects:** no test today. B adds one to #549's evidence-job spec.

### M6 · BUG-024: other jobs with no cross-instance lock

- **Status:** decided as A, now rather than later. #590 locks the seven jobs that had no guard, and #553 the stale-report check.
- **Question:** should every scheduled job be locked so two API instances cannot run it at once?
- **Today:** with #553, the stale-report check, notification receipts and retention use `runExclusively`, and sends and deletion claims use `SKIP LOCKED`. The evidence job, identical-copy removal, hash backfill, orphan reconcile, gallery close and pending-cleanup sweeps and both gallery notifiers have no lock. The bug backlog says a double run of the evidence job or hash backfill creates duplicate ACTIONED linked reports. Copilot runs `count: 1` (`api/copilot/api/manifest.yml:20`), so this only happens during a deploy overlap or after scale-out. Five of these jobs are off today (`:56-60`, FEAT-005).
- **Options:**
  - A. Wrap the remaining jobs in `runExclusively` now. Cost: S–M, one PR on the pattern #553 uses.
  - B. Do it before FEAT-005 turns the jobs on or FEAT-021 scales out. Cost: the same work, later.
  - C. Leave it. Cost: duplicate reports and double alerts once a second instance runs.
- **Recommendation:** B, with FEAT-005 as the deadline. Start with the evidence job and the hash backfill, which write rows.
- **Affects:** no `it.failing` test. #552's db suite shows the pattern for one more test per job.

## Users

### U1 · AU-7: a name must have more than spaces

- **Status:** settled. The code shipped in #556 (merged 2026-12-18, with #558 to #563 on top of it), and that merge settles the decision as A.
- **Question:** can you confirm that a display name made only of spaces is refused?
- **Before #556:** `IsNotEmpty` only refused `""`, so onboarding stored `"   "`. #556 trims names on onboarding and on `PATCH /users/me` (`users/dto/create-user-details.dto.ts:9-22` on main), so a blank name gets 400 and names are stored trimmed. The app already applies the same rule (`mobile/features/profile/hooks/use-edit-display-name-form.ts:12` `trim().min(1)`, and `use-onboarding-details-screen.ts:41-88`). Strictly, the rule is "not only whitespace": a zero-width character survives `trim()` in both the app and the API.
- **Options:**
  - A. Confirm: trim, then require at least one character. Cost: none, already in #556.
  - B. Store names exactly as sent. Cost: rework #556 and drop the AU-7 test. Members can show a blank name.
- **Recommendation:** A. The API then matches the app.
- **Affects:** #556 (also fixes AU-1, AU-2 and AU-6), and #558 to #563, which were stacked above it; all merged.

### U2 · BUG-014: how much of the photo move runs inside the delete request

- **Status:** decided as A, with a time budget of 5 seconds rather than a batch of 500, which takes about 3 minutes. Built in #594. It applies only where the reconciler is on.
- **Question:** when someone with many photos in shared events deletes their account, should the request move all those photos before answering, or only some and leave the rest to the hourly job?
- **Today:** `drainRekeys` (`users/account-deletion-outbox.service.ts:136` on main) moves every kept photo inside `DELETE /users/me`, about 8 S3 and database round trips each. About 1,500 photos take around 10 minutes: the load balancer answers 504, the app signs out on the next tap's 401, and after the 5-minute lease (`users/users.constants.ts:39`) a retry runs a second pass beside the first. The steps are safe to repeat, so nothing breaks, but the work doubles.
- **Options:**
  - A. Cap the request at one batch (500) or a time budget, and let the hourly reconciler move the rest. Cost: S–M. Remaining photos stay on keys naming the deleted account until the reconciler runs, so the reconciler must be on (FEAT-005; it is off on staging).
  - B. Renew the lease between batches. Cost: S–M. The request still outlives the load balancer, and a deploy can kill it midway (BUG-041).
  - C. Move everything to the reconciler. Cost: S, the fastest request, with the same FEAT-005 dependency as A.
- **Recommendation:** A, and turn the reconciler on.
- **Affects:** no test on main. #560 merged without its batch-limit `it.failing` test; that coverage is tracked in [EV-402](https://linear.app/mehrshadfb/issue/EV-402). A test that stops the drain at one batch comes back with A.

### U3 · BUG-037: retried delete after the account is gone

- **Status:** decided as B. #592 corrects the docs and #593 the app. The app counts a 401 as done only when an earlier tap may have started the deletion, since a session can also end on its own.
- **Question:** if the app loses the reply to "delete my account" and retries after the deletion finished, should the retry say "done" (204, as the docs say) or "signed out" (401, as it does today)?
- **Today:** the old token belongs to a deleted (tombstoned) identity, so the auth guard answers 401 before the route runs. `docs/account-deletion.md:164` and `:370` say 204 when the row is already gone. A retry while the deletion is still running already works.
- **Options:**
  - A. Let a tombstoned token through on `@AllowDeletionInProgress` routes. Cost: S–M in the auth path, for one rare retry. The test passes.
  - B. Change the docs to 401, and make the delete screen treat a 401 after a delete tap as done. Cost: S, docs plus a small app check. The test is rewritten to pin 401.
- **Recommendation:** B. The person ends in the same state either way, and a deleted identity's token should not reach more routes.
- **Affects:** `auth/jwt-auth.guard.spec.ts:274` on main (from #563), `it.failing`. It is rewritten with B and flips with A.

### U4 · Error filter looks up codes with `in`

- **Status:** decided as A. Built in #595.
- **Question:** should the API close a one-line gap where an error code such as `constructor` would count as a known error?
- **Today:** `errorCodeOf` checks `code in API_ERROR_REGISTRY` on a plain object (`common/filters/all-exceptions.filter.ts:25` on main), so inherited keys pass. Only server code sets `code`, and nothing sets such a value. No test pins it.
- **Options:**
  - A. Use `Object.hasOwn`. Cost: one line plus a unit test.
  - B. Leave it. Cost: none today.
- **Recommendation:** A, added to the next fix PR. It is not worth a PR of its own.
- **Affects:** nothing blocked.

## Auth

### A1 · An Auth0 key set with no key ids

- **Status:** decided as A. Built in #595.
- **Question:** if Auth0 ever served signing keys without ids, should the API sign everyone out (401) or report itself unavailable (503) until a usable set loads?
- **Today:** `SigningKeySet.fetch` (`auth/signing-key-set.ts:107-133` on main) keeps only keys with a `kid`. A set with none replaces the good set with an empty one, so every token gets 401 and the app signs every user out. An empty `keys` array already counts as a failed fetch (503, and the last good set is kept). #563 pins both. Auth0 always sets `kid`, so this case is theoretical.
- **Options:**
  - A. Treat a set with no usable key as a failed fetch: keep the last good set, and answer 503 if there is none. Cost: S, a few lines plus flipping one #563 test.
  - B. Leave it. Cost: none unless Auth0 changes, then a mass sign-out.
- **Recommendation:** A, at low priority. A mass sign-out is worse than a short outage, and the change is small.
- **Affects:** the passing test from #563, on main, that pins the 401.

## Notifications

### N1 · A push queued before an organizer was demoted

- **Status:** decided as B. Built in #589.
- **Question:** if an organizer is made a viewer after a "report to check" or "photo hidden" push was queued, should they still receive it?
- **Today (with #566):** the sender skips suspended accounts and people no longer in the event (`notifications/notification-sender.service.ts:233-253` on #566), but not people whose role changed. A demoted organizer gets the push and opens a reports screen they can no longer use. The window is the time between queueing and sending, usually under a minute, longer while Expo retries.
- **Options:**
  - A. Leave it. Cost: a rare, confusing push.
  - B. In the sender, require `ORGANIZER` for the `reports` channel. Only `REPORT_TO_CHECK` and `PHOTO_HIDDEN` use it (`notifications/notification-catalogue.ts`), so no new catalogue field is needed. Cost: S, add `accessLevel` to the existing `eventAccesses` select plus one test.
  - C. Add an audience field per notification type to the catalogue. Cost: S–M, more general than needed today.
- **Recommendation:** B. It is cheap because the channel already marks organizer-only pushes. It can follow #566 or ride on M2's PR.
- **Affects:** nothing blocked. #566 can merge as is.

## Cross-cutting

### X1 · Postgres race tests are not run in CI

- **Status:** decided as A. Built in #600.
- **Question:** should CI run the real-database tests that prove the race fixes, or keep them as a manual step?
- **Today:** `pnpm test:db` (`api/package.json:32`) is not in `.github/workflows/ci.yml`. The fixes in #524 (last organizer), #553 (stale-report lock), #561 (double onboarding, merged) and #566 (late receipt) are each proven only by db suites (#523, #540 and #562 merged, #552, `notifications.db.spec.ts`) that someone has to run by hand. #524 adds a unit test of the lock order so CI covers part of it.
- **Options:**
  - A. Add a CI job with a Postgres 18 service that runs `pnpm test:db`. Cost: S–M in CI setup, plus a few minutes per API run.
  - B. Keep the suites opt-in. Cost: none now, but a regression in a lock or claim goes unnoticed.
- **Recommendation:** A, as its own `ci:` PR after these stacks merge.
- **Affects:** nothing blocked.
