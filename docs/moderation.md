# Moderation: reports and blocks

Everglow albums are invite-only, but the photos in them are still user-generated content. App Store guideline 1.2 and Google Play's User Generated Content policy ask the same things of such an app:

- users accept terms that forbid objectionable content and abusive users;
- they can **report** content and users;
- they can **block** abusive users;
- objectionable content is **filtered** before it is posted;
- the **developer acts on reports**, in a timely way.

Since June 2026, guideline 1.2 says outright that removing violating content is the developer's responsibility. Rejections in practice expect action within 24 hours.

This document is the design we are building toward. Most of it is built. The parts that aren't are marked **Planned**, with their issue. Launch is Canada and the US only. The legal duties covered here are US and Canadian ones: NCMEC reporting, the TAKE IT DOWN Act, Canada's mandatory reporting act, PIPEDA and Quebec Law 25. EU and UK rules (the DSA, the Online Safety Act) come in when those markets open.

Everything lives in `api/src/moderation/`. The `events` and `photos` modules gain only read filters:

- `PhotosService.listPhotos` and `PhotosService.findOne` apply `PhotoVisibilityService.whereVisibleTo` (§5)
- `photoCount` on event responses and on the participants list counts what that filter lets through (§5)
- the participants list carries `isBlockedByCaller` (§6)

## Built and planned

| Part                                                                                                     | Status                  | Issue                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Reports on photos, members and events; hiding; blocks; bans; under review; terms; rate limits            | Built                   | [EV-7](https://linear.app/mehrshadfb/issue/EV-7), [EV-38](https://linear.app/mehrshadfb/issue/EV-38), [EV-56](https://linear.app/mehrshadfb/issue/EV-56), [EV-11](https://linear.app/mehrshadfb/issue/EV-11) |
| Two queues: where a report starts, what moves it to the platform, who may close it (§3)                  | Built                   | [EV-114](https://linear.app/mehrshadfb/issue/EV-114)                                                                                                                                                         |
| Report history: reports outlive their event, and record why and by whom they closed (§1, §3)             | Built, replaces PR #142 | [EV-60](https://linear.app/mehrshadfb/issue/EV-60)                                                                                                                                                           |
| Deletes wait for moderation: an event with OPEN reports or under review can't be deleted (§7)            | Built                   | [EV-106](https://linear.app/mehrshadfb/issue/EV-106)                                                                                                                                                         |
| Evidence snapshots, quarantine instead of purge, retention and holds (§7)                                | Built                   | [EV-61](https://linear.app/mehrshadfb/issue/EV-61)                                                                                                                                                           |
| `CHILD_SAFETY` and `NON_CONSENSUAL_INTIMATE_IMAGE` reasons, hiding and holds (§2, §5, §7)                | Built                   | [EV-62](https://linear.app/mehrshadfb/issue/EV-62)                                                                                                                                                           |
| NCMEC and Cybertip.ca registration, the runbooks, the TAKE IT DOWN web form (§7)                         | Planned                 | [EV-62](https://linear.app/mehrshadfb/issue/EV-62), [EV-116](https://linear.app/mehrshadfb/issue/EV-116)                                                                                                     |
| Photo hashes at confirm, identical-copy removal, and refusing re-uploads of removed intimate images (§7) | Built                   | [EV-201](https://linear.app/mehrshadfb/issue/EV-201)                                                                                                                                                         |
| Child-safety images: identical-copy removal and refusing re-uploads (§7)                                 | Built                   | [EV-239](https://linear.app/mehrshadfb/issue/EV-239)                                                                                                                                                         |
| Platform tools: act on any report, evidence links, holds, lift reviews (§8)                              | Built                   | [EV-59](https://linear.app/mehrshadfb/issue/EV-59)                                                                                                                                                           |
| Suspending accounts and events, fixing and deleting events (§8)                                          | Built                   | [EV-58](https://linear.app/mehrshadfb/issue/EV-58)                                                                                                                                                           |
| A permanent record of what moderators do (§8, The audit log)                                             | Built                   | [EV-123](https://linear.app/mehrshadfb/issue/EV-123)                                                                                                                                                         |
| Upload screening (§11)                                                                                   | Planned                 | Filed once this design is agreed                                                                                                                                                                             |
| Telling organizers about reports and uploaders about removals                                            | Planned                 | [EV-33](https://linear.app/mehrshadfb/issue/EV-33)                                                                                                                                                           |

## Who moderates

**Organizers moderate their own event first.** They know the guests, and most reports in a wedding album are a spam photo or a falling-out between friends.

**The platform can act on any report at any time.** It is the only one who acts when an organizer can't judge fairly or can't see the content:

- the report is about an organizer;
- the report is about the event itself;
- the gallery has closed;
- the report is for child safety or an intimate image;
- organizers left it for 24 hours.

A report that reaches the platform never goes back to organizers.

---

## 1. Model

```prisma
model Report {
  eventId?           // SET NULL
  eventTitle         // the event's title when the report was filed
  reporterId?        // SET NULL; null from the start on an automated report (§11)
  source             // USER | AUTOMATED (planned, §11)
  targetType         // PHOTO | MEMBER | EVENT
  photoId?           // SET NULL, PHOTO reports only
  reportedUserId?    // SET NULL: the reported member, or the uploader of the reported photo
  reason             // SPAM | NUDITY_OR_SEXUAL | HARASSMENT | VIOLENCE | OTHER
                     //   | CHILD_SAFETY | NON_CONSENSUAL_INTIMATE_IMAGE
  note?              // VarChar(500)
  queue              // ORGANIZERS | PLATFORM (§3)
  escalationReasons  // ReportEscalation[]: why it reached the platform, logged lowercase (§9)
  escalatedAt?       // when it moved to PLATFORM, or was filed there
  overdueAlertedAt?  // when the platform was told it is overdue (§9)
  status             // OPEN | ACTIONED | DISMISSED | TARGET_GONE
  closedReason?      // why it closed (§3)
  closedByRole?      // ORGANIZER | PLATFORM | SUBJECT | SYSTEM (§3)
  resolvedById?      // SET NULL
  resolvedAt?
  holdUntil?         // the purge skips it until then
  holdReason?        // CHILD_SAFETY | INTIMATE_IMAGE | LAW_ENFORCEMENT | LEGAL
  authorityReference? // CyberTipline or police reference number
}

model ReportEvidence {  // one per report, written when the report is filed
  reportId            // CASCADE: it lives as long as its report
  objectS3Key?        // the photo, the event's cover or the member's profile picture; no foreign key
  contentType?, sizeBytes?
  evidenceS3Key?      // the quarantined copy under evidence/ (§7)
  sha256?             // of the copy, computed by S3 while copying
  quarantinedAt?, quarantineFailedAt?
  subjectUserId?      // no foreign key: kept after the account is deleted
  subjectUsername?
}

model ReportFormerOrganizer {  // written only by triggers (§8)
  reportId       // CASCADE
  userId         // CASCADE
  @@id([reportId, userId])
}

model UserBlock {
  blockerId      // CASCADE
  blockedId      // CASCADE
  @@unique([blockerId, blockedId])
}
```

### Why a target type plus two nullable keys

A report points at a photo, at a member or at the event. They are stored as plain foreign keys, because a polymorphic `targetId` could not be a foreign key at all, and then nothing would clean up after a deleted photo.

`targetType` is stored rather than derived from which key is set, because the keys are `SET NULL`. Once the photo or the account is gone, the enum is what still says what kind of thing was reported.

`reportedUserId` is filled for both PHOTO and MEMBER reports: for a PHOTO report it is the photo's uploader at the time. That one column answers "is this report about me?" for either kind. That's what these rules need:

- the self-report rule (§2);
- routing a report about an organizer to the platform (§3);
- the rule that you can't close a report about yourself (§3).

### Why the status, a closed reason and a role

`status` is what lists filter on. `closedReason` says exactly what happened, and `closedByRole` says in which capacity the closer acted (§3). Keeping them apart answers questions the old `ACTIONED` could not:

- **Did an organizer remove the photo, or did its uploader delete it to escape the report?** `PHOTO_REMOVED` by `ORGANIZER`, against `PHOTO_DELETED` by `SUBJECT`.
- **How many verdicts has this account had against it?** Count `ACTIONED` only. `TARGET_GONE` is not a verdict.
- **Which closures were the platform's?** `closedByRole = PLATFORM`. The same person can be an organizer in one event and a platform moderator.

`resolvedById` is the person and is nulled with their account; `closedByRole` survives it. For the platform it is `resolvedByStaffId` instead, and staff are never deleted (§8).

### What happens on delete

| Relation                  | On delete | Why                                                                                                                                                                                           |
| ------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Report.eventId`          | `SetNull` | Reports are the only lasting record of abuse. An event with OPEN reports can't be deleted (§7), so only closed reports outlive their event, and `eventTitle` still says where they came from. |
| `Report.reporterId`       | `SetNull` | A reporter deleting their account must not erase the evidence. The report stays, and still counts towards hiding.                                                                             |
| `Report.photoId`          | `SetNull` | The report stays as a record, and its `ReportEvidence` keeps the content (§7). What happens to its OPEN reports depends on who deleted the photo (§3).                                        |
| `Report.reportedUserId`   | `SetNull` | A reported account can be deleted like any other. `ReportEvidence` keeps who it was for the retention window (§7).                                                                            |
| `Report.resolvedById`     | `SetNull` | The verdict outlives the person who gave it; `closedByRole` still says in which capacity.                                                                                                     |
| `Report.resolvedByStaffId` | `Restrict` | Staff are disabled, never deleted, so who decided for the platform stays known (§8).                                                                                                        |
| `ReportEvidence.reportId` | `Cascade` | Evidence lives exactly as long as its report: both are purged together after the retention window (§7).                                                                                       |
| `ReportFormerOrganizer.reportId` | `Cascade` | Who used to organize the reported event matters only while the report is kept.                                                                                                                |
| `ReportFormerOrganizer.userId` | `Cascade` | It only decides what that account may do as a moderator (§8), so nothing of it outlives the account.                                                                                          |
| `UserBlock.blockerId`     | `Cascade` | A block means nothing once either side is gone.                                                                                                                                               |
| `UserBlock.blockedId`     | `Cascade` | Same.                                                                                                                                                                                         |

Account deletion is never refused because of a report or a block, and `AccountDeletionPrepService` needs no extra prep for them ([account-deletion.md §6](./account-deletion.md#6-prep-making-the-row-deletable)). What it does with a sole organizer's event that still has OPEN reports is in §7.

### Constraints Prisma cannot express

Added by hand in the migrations. Each is written so that a later `SET NULL` still passes: a comparison with `NULL` is `NULL`, and a `CHECK` only rejects `FALSE`.

| Constraint                                | Rule                                                                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `Report_member_target_has_no_photo_check` | `targetType = 'PHOTO' OR photoId IS NULL`                                                                                      |
| `Report_reporter_is_not_reported_check`   | `reporterId <> reportedUserId`                                                                                                 |
| `Report_resolution_matches_status_check`  | OPEN has no `resolvedAt` and no `resolvedById`; a closed report has a `resolvedAt`                                             |
| `Report_closure_matches_status_check`     | OPEN has no `closedReason` and no `closedByRole`; a closed report has both, or neither if it closed before they were recorded  |
| `Report_resolver_matches_role_check`      | `closedByRole = 'PLATFORM'` has no `resolvedById`; any other role, or none, has no `resolvedByStaffId`                         |
| `EventBan_one_banner_check`               | At most one of `bannedById` and `bannedByStaffId`                                                                              |
| `Report_user_source_has_reporter_check`   | Planned. `source = 'AUTOMATED' OR reporterId IS NOT NULL` at insert (a trigger, not a CHECK, since `SET NULL` must still pass) |
| `UserBlock_no_self_block_check`           | `blockerId <> blockedId`                                                                                                       |

Three triggers write `ReportFormerOrganizer`, so no code path has to remember to: `keep_departed_organizer_on_delete` and `keep_departed_organizer_on_demotion` on `EventAccess`, and `keep_organizers_of_deleted_event` on `Event`, which runs before the delete nulls `Report.eventId`. They skip an account that is being deleted and a report that is being purged.

### One OPEN report per reporter and target

Three partial unique indexes, declared in the Prisma schema (`partialIndexes` preview feature):

```sql
UNIQUE ("reporterId", "photoId")                                 WHERE status = 'OPEN'
UNIQUE ("reporterId", "eventId", "reportedUserId", "pictureKey") WHERE status = 'OPEN' AND "targetType" = 'MEMBER'
UNIQUE ("reporterId", "eventId", "pictureKey")                   WHERE status = 'OPEN' AND "targetType" = 'EVENT'
```

They are the **only** duplicate check. `ReportsService` inserts with `skipDuplicates` (`ON CONFLICT DO NOTHING`), and when no row comes back it returns the caller's existing OPEN report, or files the new one again when that report was decided in the meantime. Filing again starts from the first read, so the checks of §2 run again; after three tries the answer is 409 `REPORT_CHANGED_CONCURRENTLY`. A report for a graver reason closes the first one just before the insert (§2). A lookup before the insert would still lose to a concurrent submission; the index cannot. Closed reports fall outside the indexes, which is what lets the same member report the same target again later.

**A person or an event is one target for each picture it has.** `Report.pictureKey` is the key of the profile picture, or of the event's cover, when the report was filed. After it changes or is removed, the same member can have a second OPEN report beside the first, and each picture gets its own verdict. The column is an empty string when there was no picture, never null: nulls don't collide, so a null would allow any number of reports. It stays empty on photo reports, where the photo is the picture.

The photo index needs no `targetType` predicate: MEMBER reports have a null `photoId`, and nulls never collide. The member index does need it, because PHOTO reports carry the uploader in `reportedUserId` too, and reporting someone's photo must not stop you from reporting them. Automated reports have a null `reporterId`, so they never collide either.

### Indexes

| Index                                                             | Serves                                                                                    |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `(eventId, status, createdAt)`                                    | The organizer queue, and the per-event lookup of photos over the hide threshold (§5)      |
| `(queue, status, escalatedAt)`                                    | The platform queue, oldest first, and the overdue check (§9)                              |
| `(reporterId, photoId) WHERE OPEN` (unique)                       | Idempotency, and "which photos has the caller an open report on?" in the photo read paths |
| `(photoId)`, `(reporterId)`, `(reportedUserId)`, `(resolvedById)` | The rows each `SET NULL` has to find when a photo or an account is deleted                |
| `(status, resolvedAt)`                                            | The retention purge (§7); holds are checked per row                                       |
| `UserBlock (blockerId, blockedId)` (unique)                       | Idempotency, the caller's block list, "did the caller block this uploader?"               |
| `UserBlock (blockedId)`                                           | The other direction of the symmetric filter, and the cascade                              |

---

## 2. Filing a report

| Endpoint                                                   | Who        | Result                                      |
| ---------------------------------------------------------- | ---------- | ------------------------------------------- |
| `POST /photos/:photoId/reports`                            | any member | 201, the caller's OPEN report on the photo  |
| `POST /events/:eventId/participants/:targetUserId/reports` | any member | 201, the caller's OPEN report on the member |
| `POST /events/:eventId/reports`                            | any member | 201, the caller's OPEN report on the event  |
| `GET /events/:eventId/reports?status=&cursor=&limit=`      | organizers | 200, `{ items, nextCursor }`, newest first  |
| `PATCH /reports/:reportId` `{ action, photos?, shown? }`   | organizers | 200, the closed report                      |

The target is in the route, so all three `POST`s share one body: `{ reason, note? }`. The platform's endpoints are in §8.

### Reasons

| Reason                          | Severe | Starts in                               | Hides the photo or cover from                                            |
| ------------------------------- | ------ | --------------------------------------- | ------------------------------------------------------------------------ |
| `SPAM`, `HARASSMENT`, `OTHER`   | no     | ORGANIZERS                              | the reporter; everyone but organizers once enough members report it (§5) |
| `NUDITY_OR_SEXUAL`, `VIOLENCE`  | yes    | ORGANIZERS, and the platform is alerted | everyone but organizers, at once                                         |
| `CHILD_SAFETY`                  | yes    | PLATFORM                                | **everyone, organizers included**, at once                               |
| `NON_CONSENSUAL_INTIMATE_IMAGE` | yes    | PLATFORM                                | **everyone, organizers included**, at once                               |

- **`CHILD_SAFETY`** is for anything that sexualizes or endangers a minor. It is valid on all three targets: a photo, a member (for grooming), or the event (for its cover). It is kept apart from `NUDITY_OR_SEXUAL` because the law treats it apart: US providers must report apparent child sexual abuse material to NCMEC, and Canadian ones to Cybertip.ca and the police (§7).
- **`NON_CONSENSUAL_INTIMATE_IMAGE`** is "an intimate image of me, shared without my consent". It is what the TAKE IT DOWN Act's 48-hour removal applies to (§7). It is valid on a photo, the event's cover, or a member who has a profile picture. On a member without one it is a 400, since there is no image.
- **Organizers never see a `CHILD_SAFETY` or `NON_CONSENSUAL_INTIMATE_IMAGE` report**, nor the photo it is about. Looking at the image is the platform's job, not a wedding host's. The organizer may also be the person who posted it.

`SEVERE_REPORT_REASONS` gains the two new reasons. `PLATFORM_ONLY_REPORT_REASONS` is the new set of the two.

### Rules

- **Any member may report**, viewers included. Authorization is CASL (`api/src/moderation/reports.abilities.ts`): `create` for members filing in their own name, `read` and `update` for organizers on the reports they may see and close (§3).
- **Not yourself**, and not your own photo: 403 `CANNOT_REPORT_SELF`. A member report of someone who isn't a member (anymore), or whose account is being deleted, is 403 `TARGET_NOT_A_MEMBER`. The membership is locked while the report is saved: someone who leaves or is removed at the same moment either has the report first, or is no member any more.
- **The photo must be visible to the reporter.** A photo they cannot see (a blocked uploader, or one already hidden from everyone) is a 404, exactly as `GET /photos/:photoId` would answer. The one exception is a photo hidden by their own OPEN report: that is a repeat, and it gets the report back. When that report is decided at the same moment, the new one is answered as if it came just after.
- **Repeats are idempotent.** While the caller's earlier report on the same target, with the same picture (§1), is OPEN, `POST` returns that report with 201 and creates nothing. The reason and note of the first submission stand, unless the new reason is graver (below). Two submissions at the same moment give one row: the partial unique index lets one insert through, and the other gets that report back (§1).
- **A graver reason replaces the first report.** While the caller's report on the target, with the same picture, is OPEN, a new one for `CHILD_SAFETY` or `NON_CONSENSUAL_INTIMATE_IMAGE` is filed like any first report, with its own snapshot, hold, deadline and alerts. The first one closes in the same transaction, without a verdict, as `REPLACED` (§3), and keeps its reason, note and evidence (`replaced-reports.ts`).
  - **A report on another picture is never replaced.** When the person's profile picture or the event's cover has changed since, or is gone, both stay OPEN, each with its own evidence, deadline and alerts. Both count towards the daily limit.
  - Only these two reasons do so. A repeat for any other one returns the OPEN report and changes nothing.
  - An intimate-image report is replaced by a child-safety one, which keeps the 48-hour deadline that is already running (§7).
  - A child-safety report is never replaced: it closes only by its own verdict (§3), so an intimate-image report after it returns the child-safety one.
  - The person still counts once towards hiding (§5), the review of the event (§4) and the daily limit. Nobody is told, no waiting time starts, and an event under review stays so.
  - The replaced report stays in the organizers' list as one that is with the platform: `queue` `PLATFORM`, OPEN until the new report is decided, and then with its outcome. A verdict on it answers 403 `REPORT_ESCALATED`. The new report isn't listed for them (`withReplacementOutcome`).
- **Not again straight after a dismissal.** Once the caller's report on a target is `DISMISSED` (by an organizer, by the platform, or because an organizer removed the caller, §6), reporting the same target again within `REPORT_DISMISSAL_COOLDOWN_DAYS` (7) is a **409** `REPORT_RECENTLY_DISMISSED`, and nothing is created. Without it, a dismissed report could come straight back, hide the photo again, and wait out the organizers' 24 hours to reach the platform, where they can no longer dismiss it. 409 rather than 429: it is about the state of this target, not the caller's request rate, and retrying soon doesn't help. The refusal tells the reporter their report was dismissed, which the photo coming back already shows. `CHILD_SAFETY` and `NON_CONSENSUAL_INTIMATE_IMAGE` reports are never refused: they go to the platform, which is the one judging them anyway. Nor is a caller who also has an OPEN report on that target: as with any repeat, they get that report back with 201.
- **At most 20 new reports a day in one event.** A member who has filed `REPORT_DAILY_LIMIT` (default 20) new reports in an event in the last 24 hours gets a **429** `REPORT_DAILY_LIMIT_REACHED` for the next one, and nothing is created. Without it, one member could bury the organizers and the platform in reports on every photo of an event.
  - The 24 hours roll: a report stops counting 24 hours after it was filed. Photo, member and event reports count together, whatever became of them.
  - `CHILD_SAFETY` and `NON_CONSENSUAL_INTIMATE_IMAGE` reports are never refused and never counted.
  - A repeat is never refused and never counted: it creates nothing, and returns the OPEN report as above.
  - One member's reports in an event take turns on a lock, so many sent at once can't pass the limit together.
  - There is no `Retry-After` header: the wait is up to a day, and the app says to try again tomorrow. The app also says that child-safety and intimate-image reports still go through. That may invite a false one, but someone who thinks they can't report abuse any more is worse.
- **The note** is trimmed, must not be empty once trimmed, and may contain newlines but no other control characters (`REPORT_NOTE_PATTERN`); anything else is a 400 before the target is looked up. It is at most 500 characters, counted after trimming.
- **Reporters are anonymous to organizers.** `ReportResponseDto` has no `reporterId`. In a small event an organizer who learns who reported them can retaliate; the id stays in the database and in the audit log (§9) for the platform.
- **Organizers learn that a report closed and when, not why or by whom.** `closedReason`, `closedByRole` and `resolvedById` are the platform's fields: a reason can be about the reporter or about someone's account (§3), and neither is the organizers' to know.
- **Organizers see who uploaded a reported photo, never who reported it.** `reportedUserId` is the uploader (or the reported member); there is no reporter field.
- **An organizer never sees a report about themselves or their own photo** ([EV-196](https://linear.app/mehrshadfb/issue/EV-196)). Its note and time could tell them who filed it. The `read` and `update` rules leave out reports whose `reportedUserId` is the caller, so such a report is not in their list and their `PATCH` is refused (§3). Another organizer of the event still sees it.

### What each role sees

| Who            | Gets                                                                                                                                                                               | Never gets                                                                                                         |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| The reporter   | `ReportReceiptResponseDto` from the `POST`s, the repeat included: `id`, `targetType`, `reason`, `note`, `status`, `createdAt`                                                      | the queue, the subject, who handles it or how it closed (§13)                                                      |
| Organizers     | `ReportResponseDto` in the list and from `PATCH`: the target, the subject, the reason and note, the queue, the status and when it closed                                           | the reporter; why and by whom it closed; reports about themselves, about the event, or with a platform-only reason |
| Platform, list | `PlatformReportListItemDto` on `GET /admin/reports`: the organizers' fields plus the event's title, the reporter, how and by whom it closed, escalation, hold and evidence summary | `authorityReference`                                                                                               |
| Platform, one  | `PlatformReportResponseDto` on `GET /admin/reports/:reportId` and the action responses: the list fields plus `authorityReference`, `lossIfDismissed` and `eventHasAnotherCover` (§4), `memberHasAnotherPicture` (§5), and `newestTargetReportAt` (§8)          | the evidence object's key or a URL (§7)                                                                            |

- **Reporting is allowed after the gallery closes**, for members and the event. Photos can't be reported then, since none can be seen (§5).
- The list uses the same keyset pagination as the photo list (`api/src/common/pagination`).

---

## 3. Who handles a report

Built ([EV-114](https://linear.app/mehrshadfb/issue/EV-114)), except the reasons and the screening that are still planned (§2, §11). The routing is `ReportsService.createReport`; the moves are `escalateToPlatform` (`api/src/moderation/report-escalation.ts`), called from the hourly check, the gallery close job, a severe dismissal, a promotion and the delete paths.

### Where a report starts

A report starts in `PLATFORM` when any of these hold at filing, and in `ORGANIZERS` otherwise. Each sets an escalation reason (§9).

| Condition                                                         | Escalation reason     |
| ----------------------------------------------------------------- | --------------------- |
| The reason is `CHILD_SAFETY`                                      | `child_safety`        |
| The reason is `NON_CONSENSUAL_INTIMATE_IMAGE`                     | `intimate_image`      |
| It is about the event itself                                      | `target_is_event`     |
| The reported member, or the photo's uploader, organizes the event | `target_is_organizer` |
| It is for nudity, about a member who has a profile picture        | none of its own       |
| The gallery has closed                                            | `gallery_closed`      |
| It came from upload screening                                     | `automated_flag`      |

A nudity report about a member with a profile picture is the platform's, as one about a cover is: a host can remove the member, but not the picture.

Any other severe report (`NUDITY_OR_SEXUAL`, `VIOLENCE`) starts in `ORGANIZERS`, so a host can take it down at once. The platform is alerted all the same (`severe_reason`), because Apple expects the developer to act within 24 hours either way.

### What moves a report to the platform

A report in `ORGANIZERS` moves to `PLATFORM` when any of these happen. `escalatedAt` is set and the reason is appended. It never moves back.

| Event                                                                              | Escalation reason     |
| ---------------------------------------------------------------------------------- | --------------------- |
| It has been OPEN for 24 hours (`ORGANIZER_RESPONSE_HOURS`), checked hourly         | `organizer_timeout`   |
| The gallery closes. Organizers can no longer see the photo, so they can't judge it | `gallery_closed`      |
| An organizer dismisses it and its reason is severe                                 | `severe_dismissed`    |
| Its reporter is removed from the event and its reason is severe (§6)               | `severe_dismissed`    |
| The reported member is promoted to organizer                                       | `target_is_organizer` |
| The reported photo is deleted without a verdict and the report is severe (below)   | `target_deleted`      |
| The reported account is deleted and the report is severe (below)                   | `target_deleted`      |
| It is about a moderator, and a decision on something else would have closed it     | `target_is_moderator` |

The gallery-close move happens in the close job, in the same pass that marks the gallery closed.

### Who may close a report

| Queue        | Who may close it                                                                                          |
| ------------ | --------------------------------------------------------------------------------------------------------- |
| `ORGANIZERS` | Any organizer of the event who is neither the reported member or uploader nor the reporter. The platform. |
| `PLATFORM`   | The platform only.                                                                                        |

- **Not the subject.** An organizer cannot see or close a report about themselves or their own photo. The CASL `update` rule leaves it out, so their `PATCH` gets 403 `ORGANIZER_ONLY` before the report is looked at. Such reports start in `PLATFORM` anyway. The rule is the backstop for a report filed before its subject became an organizer, which another organizer can still close.
- **Not the reporter.** A reporter who is later promoted can't close their own report: 403 `CANNOT_RESOLVE_OWN_REPORT`. Another organizer has to.
- **The same goes for a platform moderator**, for as long as another one can decide (§8).
- **A member who isn't an organizer** gets 403 `ORGANIZER_ONLY`, for listing reports too (built).
- **A `PLATFORM` report** answers 403 `REPORT_ESCALATED` to an organizer's `PATCH`.

**What organizers see.** `GET /events/:eventId/reports` lists the event's PHOTO and MEMBER reports in both queues, each with its `queue`. Reports in `PLATFORM` are read-only for organizers, so they know the platform has them. Three kinds are never listed: reports about the event itself (built), reports with a reason in `PLATFORM_ONLY_REPORT_REASONS`, and reports about the calling organizer or their own photo. The last are filtered per caller, so a co-organizer still sees them.

### Verdicts

Closing a report is an action, not a label (built). The closer says what to do, and the API does it and records the outcome in one transaction:

| `action`        | What it does                                                                                                                                                                                | Closes as                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `REMOVE_PHOTO`  | Deletes the reported photo. For organizers, photo reports only; on a member report it is a 400. The platform's also removes a cover (§4) or a profile picture (§5).                                                                                                            | `ACTIONED`, `PHOTO_REMOVED`  |
| `REMOVE_MEMBER` | Removes the reported member from the event and bans them from rejoining (§6), and for a photo report deletes that photo too. `photos: DELETE` also deletes their other photos in the event. | `ACTIONED`, `MEMBER_REMOVED` |
| `DISMISS`       | Nothing. The content stays, and a photo hidden by its reports is back. A severe report moves to the platform instead of closing.                                                            | `DISMISSED`, `DISMISSED`     |

The platform has these and more (§8), among them one verdict of its own:

- **`UPHOLD` closes a report about a member or an event as right, once they have been dealt with** (`PlatformUpholdService`). It takes a `CHILD_SAFETY` report about anyone, and any report about a moderator (below); on others it is a 400, and so it is on an intimate image, whose removal upholds it (§4). Without it some true reports could only be dismissed: `REMOVE_MEMBER` refuses an event's only organizer and an account that is gone, and a report about the event has no removal at all. Child sexual abuse material has to be reported to the authorities by law, so what we record about such a report must not say "nothing was wrong".
  - It closes as `ACTIONED`, with what was done as its reason:

    | The report is about | Done first                               | `closedReason`      | Otherwise                          |
    | ------------------- | ---------------------------------------- | ------------------- | ---------------------------------- |
    | a member            | the account is gone                      | `ACCOUNT_DELETED`   |                                    |
    |                     | the account is suspended                 | `ACCOUNT_SUSPENDED` |                                    |
    |                     | the event is gone                        | `EVENT_DELETED`     |                                    |
    |                     | they were removed from the event         | `MEMBER_REMOVED`    | 422 `REPORTED_MEMBER_STILL_ACTIVE` |
    | the event           | the event is gone                        | `EVENT_DELETED`     |                                    |
    |                     | the event is suspended                   | `EVENT_SUSPENDED`   | 422 `REPORTED_EVENT_STILL_ACTIVE`  |

  - Someone who only left the event hasn't been removed: the invitation link lets them back in. `REMOVE_MEMBER` bans them, and upholds the report by itself.
  - It closes that one report. Each of these reports gets its own look.
  - It removes nothing, tells nobody, and asks for no report to the authorities: a moderator may rightly find that none is due. `authorityReportedAt` in the answer is null when there is none, so the dashboard can ask, and the audit log keeps whether there was one (`authorityReported`).
  - A moderator who is reported gets the same 403 to it whatever the report about them is for, open or closed: the check comes before every other (§8). Nobody shows them that it was used either: `aboutCaller` has no `closedReason`, and the audit log leaves the entry out.
  - It stays as decided when the account's suspension is lifted or the event restored later.
  - On a photo report it is a 400: `REMOVE_PHOTO` upholds that one, also when the photo is gone.

- **One verdict closes every OPEN report on the target that the closer may close.** "The target" is the photo for a photo report and the member for a member report. So a photo reported by five people is one decision, not five (built). There are three exceptions:
  - **A `DISMISS` by the platform** leaves open the `CHILD_SAFETY` and `NON_CONSENSUAL_INTIMATE_IMAGE` reports filed for another reason than the one dismissed. Each is its own request: it keeps its deadline (§7), keeps the photo hidden (§5), and gets its own verdict.
  - **A `CHILD_SAFETY` report closes only by a verdict on child safety** (`NOT_CHILD_SAFETY`): one on the report itself, or on another `CHILD_SAFETY` report about the same photo or, for a member report, the same member. Such a report may have to go to the authorities by law, so it must not close unseen while someone decides something else. It stays OPEN when:
    - a removal answers a report with another reason, on the same photo or member, or deletes the photo along with the member's others;
    - the account or the event is suspended, or the event is restored or deleted (§8);
    - the photo goes because it is identical to a removed intimate image (§7).

    It keeps its evidence copy (§7), its place in the queue, its 24-hour goal and its reminders (§9), and is decided on that evidence: `REMOVE_PHOTO` upholds it when the photo is gone, `REMOVE_MEMBER` when the member is out of the event, and `UPHOLD` when the account or event is suspended or gone. The person isn't told a second time that they were removed. Its hash is refused, and identical photos are removed, only from its own verdict on.
  - **An intimate-image report about a person closes only by a verdict on that picture** (`NOT_JUDGED_ON_ITS_OWN`): one on the report itself, or on another intimate-image report about them in the same event that keeps the same profile picture (the same `objectS3Key`). `REMOVE_PHOTO` and `DISMISS` count for that picture in every event (below). One that keeps another picture stays OPEN, and so does one with no key to compare. Closing such a report as right removes every identical image for good (§7), so it also stays OPEN when a verdict on another report removes them from the event, also with `photos: DELETE`, and when their account is suspended or the event is deleted (§8).
  - **A verdict on a person's profile picture counts for that picture in every event** (`settledOnPicture`), since the picture belongs to the account. The reports are found by the key they keep, so this works without the event and without the account:
    - `REMOVE_PHOTO` closes the nudity reports that keep the picture, and the intimate-image ones when the report itself is one. Reports for other reasons stay OPEN: they can be about what the person does.
    - `DISMISS` of a nudity or intimate-image report closes the ones with the same reason that keep the picture, besides what it closes in its own event.
    - `REMOVE_MEMBER` closes reports in its own event only. On an intimate-image report it also makes the picture a removed image, which takes it off the profile and closes the intimate-image reports on it elsewhere (§7).
  - **A `DISMISS` by the platform closes no report about a person that keeps another profile picture** than the report dismissed (`keepsNoOtherPicture`), whatever either is for: nobody looked at that one. A report that keeps none closes as before.
  - **Any verdict** leaves open the other reports about a moderator (below).
  - **`REMOVE_MEMBER` never shows a hidden photo again.** With `photos: KEEP` (the default) the member's photos stay, so it closes only the MEMBER reports about them, plus, on a photo report, the reports on that photo, which it deletes. Reports on their other photos stay OPEN, and so does whatever they hide (§5): closing them would show a photo hidden for nudity to the whole event after a routine removal. They are judged on their own, by a removal of the photo, a dismissal, or the 24-hour move to the platform. With `photos: DELETE` it closes everything reported about the member in the event, photos included, since the photos go too. The platform's `REMOVE_MEMBER` follows the same rule, in both queues.
  - A removal by an organizer leaves the target's `PLATFORM` reports OPEN. The photo is gone and its evidence is kept (§7), and the platform still reviews, for example to report to NCMEC.
  - A dismissal by an organizer closes only non-severe `ORGANIZERS` reports. Severe ones move to `PLATFORM`.
- **An organizer dismisses no report they haven't seen.** The app sends when the newest report was filed that its screen showed (`shown.newestTargetReportAt`). A dismissal that would close a newer one gets 409 `CHANGED_SINCE_SHOWN` and does nothing, and the organizer reads the reports again. Without this the newer one is dismissed unread, a photo it helped hide comes back, and its reporter can't send it again for days (§2).
  - **Only what the dismissal would close counts**, and the organizer can list all of that. So the refusal never hints at a report they can't see. It comes after every other one, and names nobody.
  - **A severe report doesn't count, nor one about a moderator**, since those move to the platform and are read there. Nor does a removal ask: it does what the newer reports want.
  - **An app from before this sends nothing**, and its dismissal closes the newer ones too.
- **Removing a member settles the reports they filed** in the event, whichever route removed them (§6).
- **Once its event is deleted, a report about a member closes alone.** Nothing says any more which reports came from the same event. Only the picture still ties reports together: a `DISMISS` of a nudity or intimate-image report also closes those with the same reason and the same picture elsewhere, as above.
- **A report is closed once.** The update is guarded on `status = OPEN`. A second verdict, including one racing the first, gets 409 `REPORT_ALREADY_RESOLVED` and removes nothing (built).
- **A removal needs something to remove.** `REMOVE_PHOTO` when the photo is gone, or `REMOVE_MEMBER` when the event or the account is gone, is a 422 (`REPORTED_PHOTO_GONE`, `REPORTED_MEMBER_GONE`) (built). On a report about a person, the platform's `REMOVE_PHOTO` needs only the picture the report keeps, not the event or the account, and an intimate-image report can always be upheld with it. Today a dismissal closes such a report. Once evidence is kept, these close without a verdict instead (below).
- The photo's S3 object is deleted after the transaction commits, once its evidence copy exists (§7). If the delete fails, the call still succeeds, a `report.photo_object_retained` warning is logged, and the orphan reconciler removes the object later (built).

### Reports about a moderator

**Only a verdict on the report itself closes a report about a moderator** (`moderator-reports.ts`), whatever it is for. A moderator sees that there is a report about them and whether it is open, but not what it is for (§8). If some closed along with another decision and the serious ones stayed open, that alone would tell them. So they all stay open:

- when the event is suspended, restored or deleted;
- when their photo or they themselves are removed for another report, or an identical photo is removed elsewhere (§7);
- when another report about the same photo or person is dismissed or upheld, by the platform or by an organizer;
- when they delete the reported photo themselves;
- when whoever filed it is removed from the event (§6).

A report left open like this goes to the platform if it was with the organizers, and is marked `TARGET_IS_MODERATOR` in `escalationReasons`. That is how the dashboard can say why it is still open. One that the decision would have left open whoever it was about may have no mark, such as a child-safety report when the decision was about something else. The moderator it is about isn't shown the mark.

This rule hides what closing would give away, not everything. One child-safety or intimate-image report about an event puts it under review and hides its cover from everyone at once (§4), and other reasons don't. A moderator who organizes that event sees both, and can guess that a serious report is behind them. In the same way, a photo is hidden from its own uploader after one report for those reasons, nudity or violence (§5), and not after one for spam.

- **Who counts.** A report is about a moderator when it names them or their photo, or is about a cover they set or an event they organize or used to: the rule for their own case (`findSubjects`, §8), for anyone on the team with an account in the app that they aren't deleting.
- **What counts is who is on the team at the moment of the other decision.** A report filed before someone joined it is kept open from then on. After they are disabled, a report settles like anyone's, except that a marked one can still be upheld.
- **It can always be closed**, also when what it is about is gone: `REMOVE_PHOTO` upholds a photo report, `REMOVE_MEMBER` or `UPHOLD` one about a person, `UPHOLD` one about an event, or `REMOVE_PHOTO` when it is about an intimate image, and `DISMISS` any. Someone who was removed already isn't told again.
- **Until then it waits like any other**: its evidence is kept (§7), it is overdue after 24 hours with the platform, and it is announced again every week (§9).
- **Only the evidence job still closes it without a verdict**, when its target has been gone for the longest we keep evidence (§7).

### Closing without a verdict

Some reports close because their target went away or another report took their place, not because anyone judged them. They close as `TARGET_GONE` and never count as a verdict.

- **A reported photo is deleted** by any path: `DELETE /photos/:photoId`, leaving or removal with `photos=DELETE`, or account deletion with `?photos=DELETE`.
  - **If the person deleting may close every OPEN report on it, the delete is that verdict.** For example, an organizer deleting someone else's reported photo closes its reports as `PHOTO_REMOVED` by `ORGANIZER`, as `REMOVE_PHOTO` would.
  - **Otherwise the evidence is kept (§7).** Non-severe `ORGANIZERS` reports close as `TARGET_GONE`, `PHOTO_DELETED`, by `SUBJECT` when the uploader deleted it and by `ORGANIZER` or `SYSTEM` otherwise. Every other OPEN report stays open, moves to `PLATFORM` (`target_deleted`), and is judged on its evidence. Deleting a photo hides it from everyone; it doesn't make a serious report go away.
  - `closeReportsOnDeletedPhotos` (`api/src/moderation/report-closure.ts`) decides this per photo, inside the transaction that deletes it.
- **The same person reports it again for a graver reason.** The first report closes as `TARGET_GONE`, `REPLACED`, by `SYSTEM`, in the platform's queue, and the new one takes its place (§2).
- **A reported member's account is deleted.** Their non-severe MEMBER reports close as `TARGET_GONE`, `ACCOUNT_DELETED`, by `SYSTEM`. Severe ones stay open and move to `PLATFORM`. Their PHOTO reports follow the photos: with `KEEP` nothing changes, and with `DELETE` the rule above applies.

### How a report closes

| `closedReason`      | `status`      | `closedByRole`                   | Meaning                                                          |
| ------------------- | ------------- | -------------------------------- | ---------------------------------------------------------------- |
| `PHOTO_REMOVED`     | `ACTIONED`    | `ORGANIZER`, `PLATFORM`          | Someone who may judge it removed the photo                       |
| `MEMBER_REMOVED`    | `ACTIONED`    | `ORGANIZER`, `PLATFORM`          | The member was removed from the event and banned from it         |
| `ACCOUNT_SUSPENDED` | `ACTIONED`    | `PLATFORM`                       | The account was suspended everywhere (§8)                        |
| `EVENT_SUSPENDED`   | `ACTIONED`    | `PLATFORM`                       | The event was suspended (§8)                                     |
| `EVENT_DELETED`     | `ACTIONED`    | `PLATFORM`                       | The platform deleted the event as its verdict, or upheld a child-safety report after it was gone |
| `DISMISSED`         | `DISMISSED`   | `ORGANIZER`, `PLATFORM`          | Judged and left as it is                                         |
| `REPORTER_REMOVED`  | `DISMISSED`   | `ORGANIZER`, `PLATFORM`          | The reporter was removed from the event and banned from it (§6)  |
| `PHOTO_DELETED`     | `TARGET_GONE` | `SUBJECT`, `ORGANIZER`, `SYSTEM` | The photo was deleted without a verdict                          |
| `ACCOUNT_DELETED`   | `TARGET_GONE` | `SYSTEM`                         | The reported member deleted their account                        |
| `REPLACED`          | `TARGET_GONE` | `SYSTEM`                         | The same person reported it again for a graver reason (§2)       |
| `ACCOUNT_DELETED`   | `ACTIONED`    | `PLATFORM`                       | A child-safety report upheld after the account was gone          |

Reports closed before this existed keep a null `closedReason`; their path can't be known. Dismissals are backfilled as `DISMISSED`.

---

## 4. Reporting the event itself

`POST /events/:eventId/reports` covers what the organizers authored: the cover, the title and the description, or the event as a whole. There is one action and no "which part" picker, as with WhatsApp's and Telegram's "Report group"; the note can say what is wrong (built).

- **Only the platform reviews it.** It is the organizers' own content, so organizers can neither see nor resolve it. The CASL `read` and `update` rules for organizers cover `PHOTO` and `MEMBER` reports only, so the queue leaves event reports out and `PATCH /reports/:reportId` answers 403 for them. Every event report starts in `PLATFORM` (`target_is_event`).
- **One OPEN event report per member and cover**, enforced by the partial unique index (§1); a repeat returns it, as for the other kinds. A check constraint keeps `reportedUserId` null on event reports; `photoId` was already limited to photo reports.
- The platform suspends, restores, fixes or deletes the event, or dismisses the reports with `PATCH /admin/reports/:reportId` (§8). A child-safety one stays OPEN through all of these. If it was right it is upheld there, once the event is suspended or gone (§3). So does any about a moderator who organizes it.
- **An intimate-image report on the cover gets its own verdict.** Suspending or restoring the event leaves it OPEN, with its 48-hour deadline running: upholding it removes every identical photo in other events for good (§7), so a suspension for something else must not decide it. The verdict is `DISMISS`, or `REMOVE_PHOTO`, which removes the reported cover, closes the intimate-image reports on that cover as `PHOTO_REMOVED`, and treats the image as any removed intimate image (§7). If an organizer has replaced the cover since, the new one stays, and nobody has looked at it: `eventHasAnotherCover` on the report says so, before the verdict and in its answer.
- **Who set the cover** is recorded on the event (`Event.coverUpdatedById`, set with the cover and cleared with it) and included in the report's `report.created` and `report.escalated` lines, so the reviewer knows whose image it is.

**The cover is hidden, the text is not.** The cover is the one image of an event that photo reports don't cover, so it is hidden the way photos are (`hiddenEventCoverIds`, `api/src/moderation/event-cover-visibility.ts`), wherever an event's `coverUrl` is returned:

- from the member who reported the event, while their report is OPEN;
- from every non-organizer while any OPEN event report is for nudity or violence (`SEVERE_REPORT_REASONS`). Organizers keep seeing it, as they keep seeing reported photos;
- from everyone, organizers included, while any OPEN event report has a reason in `PLATFORM_ONLY_REPORT_REASONS`.

A hidden cover reads as `coverUrl: null`, the same as no cover. The title and description are never hidden automatically: hiding an event's name would be confusing, and text waits for review.

### Under review

When enough members report the event itself, it goes **under review** (`Event.underReviewAt`). Each member counts once, also with a report on each of two covers, and enough is `underReviewThreshold(memberCount, anySevere)`:

- **Any OPEN event report with a reason in `PLATFORM_ONLY_REPORT_REASONS`:** one is enough.
- **Any OPEN event report for nudity or violence:** the photo hide threshold, `reportHideThreshold`: 3, or 2 in an event of 3 members or fewer.
- **None severe:** the same, or a tenth of the members rounded up (`UNDER_REVIEW_MEMBER_SHARE`), whichever is more. Events of up to 30 members are unchanged; a 100-member event needs 10 and a 300-member one 30. A few members of a large event can't pause it with spam reports, while severe content still pauses it quickly.

| Members | None severe | Nudity or violence | Child safety or intimate image |
| ------- | ----------- | ------------------ | ------------------------------ |
| 3       | 2           | 2                  | 1                              |
| 4–30    | 3           | 3                  | 1                              |
| 100     | 10          | 3                  | 1                              |
| 300     | 30          | 3                  | 1                              |

Every event report reaches the platform anyway. The threshold only decides when the event pauses by itself, before anyone has looked.

While an event is under review:

- **No one can join.** `POST /events/join` answers 403 with `code: "EVENT_UNDER_REVIEW"`, after the ban check, so a removed member still hears that they were removed, and after an organizer's block, which stays the unknown-link 404 (§6).
- **No photos can be added.** `POST /events/:eventId/photos/upload-urls` answers the same 403, organizers included. Slots minted before can still be confirmed.
- **Members keep access.** Nothing is hidden beyond what §4 and §5 already hide, and nothing is deleted.
- **No one deletes another member's photo.** `DELETE /photos/:photoId` answers 403 `EVENT_UNDER_REVIEW` to an organizer deleting a photo they did not upload, and so does removing a member with `photos: DELETE` (§6). An unreported photo has no evidence copy, so it would be gone before the platform looked. The uploader can still delete their own, through the evidence copy (§7), and an organizer's verdict on a report can still remove the photo it is about, which has such a copy.
- **Organizers can still change the cover**, so they can replace one that was reported.
- **Every event response carries `status: "UNDER_REVIEW"`** (otherwise `"ACTIVE"`), so the app can say so on the event screen.
- **The event can't be deleted, and the close job removes none of its photos** until the review is lifted (§7).

The report that puts the event under review is escalated with `event_under_review` (§9); later reports are not, since the event is already there. The update only matches an event not yet under review, so of two reports that cross the threshold together exactly one says so.

**Only the platform lifts it**: with `POST /admin/events/:eventId/lift-review`, with a restore that leaves no event report OPEN (§8), or by dismissing the last OPEN event report (`PATCH /admin/reports/:reportId` with `DISMISS`), which lifts the review in the same transaction and logs `event.review.lifted` with `trigger: "dismissal"`. A single false child-safety report therefore no longer freezes an event past its dismissal. Organizers resolving other reports do not lift it. `lift-review` ends it while its event reports are still OPEN, and those keep no photos: once the gallery has closed, only photos with an OPEN report of their own stay (§7).

**A dismissal can delete photos, and the answer warns of it.** After the gallery has closed, a report on a photo, or the review an event report keeps up, is all that holds photos back from the close job (§7). Dismissing the last one lets them go, which nothing in the word "dismiss" says. So `GET /admin/reports/:reportId`, and every answer with a single report, has `lossIfDismissed`, how many photos go and whether the event itself does (`photosDeletedIfDismissed` is its number alone, for a dashboard from before it):

- the number of photos the dismissal would cause to be deleted for good: within the hour, or within a day when the event has no members left and goes as a whole (§7), which it says apart, since such an event can go without a single photo in it;
- 0 and false when nothing would go: the gallery is open, another report, the review or a suspension still holds them, or they are about to go anyway;
- null once the report is closed, and on a report about the moderator who asks (§8), since the loss depends on the event's other reports;
- as things are at that moment. It is a warning to show before the decision, not a promise.

The close job and this number read the same rule, `removablePhotos` (`api/src/photos/removable-photos.ts`), so whatever else comes to hold a closed gallery's photos belongs there. The other verdicts have no such number: they delete what they name.

---

## 5. Hiding reported photos

Hiding is a **filter in the photo read paths**. `PhotoStatus` is untouched and nothing is deleted, so every hide is undone by dismissing the reports.

1. **A photo is hidden from its reporter at once**, for as long as that report is OPEN.
2. **A photo is hidden from everyone except the event's organizers** once its OPEN reports reach the event's threshold:

   | Members in the event (uploader included) | OPEN reports that hide a photo          |
   | ---------------------------------------- | --------------------------------------- |
   | 4 or more                                | `REPORT_HIDE_THRESHOLD` = 3             |
   | 3 or fewer                               | `SMALL_EVENT_REPORT_HIDE_THRESHOLD` = 2 |

   Three keeps one member, or a pair acting together, from taking a photo down for the whole event. An event with fewer than three members besides the uploader could never collect three, so two are enough there. It is never one. In an event of two only rule 1 can apply, and the organizer sees the report.

   One OPEN report per reporter is enforced by the database (§1), so counting rows is counting distinct reporters.

3. **A photo is hidden from everyone except the event's organizers after one OPEN report for nudity or violence**, or one OPEN automated report (§11). Leaving such a photo up while it collects more reports costs more than hiding a harmless one until someone looks.
4. **A photo is hidden from everyone, organizers included, after one OPEN report with a reason in `PLATFORM_ONLY_REPORT_REASONS`.** Only the platform looks at it.
5. **Resolving restores.** A dismissal brings the photo back for everyone, reporters included; a removal deletes it, so there is nothing to restore. **No other verdict un-hides a photo:** removing its uploader with `photos: KEEP` leaves the reports on it OPEN (§3), so it stays hidden until someone judges the photo itself.
6. **Removed reporters stop counting.** Removing a member closes the non-severe `ORGANIZERS` reports they filed in the event as `REPORTER_REMOVED` (§6), so three accounts can't keep a host's photo hidden after the host has removed them. Their severe reports move to the platform instead, so a host can't clear a nudity report by removing whoever filed it. One about a moderator stays open and moves to the platform too (§3).

"Everyone" includes the uploader. Under rules 2 and 3, organizers still see the photo, because they are the ones who have to judge it.

**A closed gallery shows nothing, to anyone.** Once an event's gallery has closed ([event-quotas.md](./event-quotas.md)), no photo of it is listed or opened, organizers included, and none can be reported. The close job removes them. The ones it keeps because of OPEN reports are kept for the platform, and their reports move to the platform's queue (§3).

The threshold is evaluated when photos are read, not stored on the photo. Members joining or leaving can move an event across the 3/4 boundary, and a stored flag would then be stale.

### Profile pictures

A profile picture belongs to the account, not to an event, so one rule hides it in every event (`hiddenAvatarUserIds`, `api/src/moderation/avatar-visibility.ts`), wherever an `avatarUrl` is returned. Everyone but the person themselves gets `null`, the same as no picture, while

- their account is suspended;
- or they have an OPEN report with a reason in `PLATFORM_ONLY_REPORT_REASONS` that keeps the picture they had as evidence (§7). A child-safety report may be about what the person does and not about the picture, and nothing says which, so each of them hides it. One filed when they had no picture hides nothing.

Reports for any other reason don't hide it. A picture set after such a report is hidden too, as an event's new cover is, and the verdict on the last one brings it back.

**The person keeps seeing their own picture**, on their profile and in their own participant row: nothing they see may tell them about such a report (§7). A photo differs: it is hidden from its uploader too.

Links that were already handed out work until they expire, 15 minutes at most.

**A moderator removes the reported picture with `REMOVE_PHOTO`**, whatever the report is for, and the person stays in their events. Only the picture the report keeps goes: one they have set since stays, and `memberHasAnotherPicture` on the report says that there is one nobody has looked at. The person sees no picture on their profile, as organizers see no cover after one is removed, and nobody is sent a notification.

### The shared filter

`PhotoVisibilityService.whereVisibleTo(callerId, event)` returns one `Prisma.PhotoWhereInput`, and it is the only place these rules exist:

```ts
{ id: { in: [] } } // once the gallery has closed: matches nothing, for anyone

{ reports: { none: { status: OPEN, reason: { in: PLATFORM_ONLY_REPORT_REASONS } } } } // an organizer: rule 4 only (today `{}`)

{
  AND: [
    { reports: { none: { reporterId: callerId, status: OPEN } } },                          // rule 1
    { reports: { none: { status: OPEN, reason: { in: SEVERE_REPORT_REASONS } } } },         // rules 3 and 4
    { reports: { none: { status: OPEN, source: AUTOMATED } } },                             // rule 3 (planned)
    { id: { notIn: photoIdsOverThreshold } },                                               // rule 2
    { NOT: { addedBy: { is: { OR: [blockedByCaller, blockedTheCaller] } } } },              // blocks, §6
  ],
}
```

- `listPhotos` ANDs it into the page query, next to `READY`, the CASL filter and the cursor.
- `findOne` asks `isVisibleTo(photoId, …)`, which is the same filter narrowed to one id. A photo missing from the list is therefore a 404 on its own, and the two cannot drift apart. Membership is still checked first, so a non-member gets 403 as before.
- `DELETE /photos/:photoId` asks the same question about someone else's photo, organizers included: a photo they can't open is a 404 there too. Organizers decide on a reported photo through its report (§3). Whoever uploaded a photo can always delete it.
- `ReportsService.reportPhoto` uses `isVisibleTo` as well (§2).
- `countVisibleTo(callerId, events)` gives `EventResponseDto.photoCount` and `countVisibleByUploader(callerId, eventId)` gives each member's `photoCount`, built from the same filter pieces, so a count always matches the photos the caller can list. It takes events that are already loaded, with the caller's role and the member count that the response needs anyway, so no event or membership is read twice. For a list of events it stays at a fixed number of queries: the blocks, one grouped report query for every event's threshold, and one grouped photo count each for the events the caller hosts and the rest.

Both callers load the event with `eventForPhotoVisibilityInclude(callerId)`, which brings the caller's membership and the member count along with the row they were loading anyway.

Cost for a non-organizer: **two** extra queries per call, run together. One is a `GROUP BY photoId … HAVING count(*) >= threshold` over the event's OPEN reports on `(eventId, status, createdAt)`: it returns the handful of photos currently waiting for someone, not a row per photo. The other reads who the caller blocked and who blocked them, from the two `UserBlock` indexes; the photo query then leaves out those uploaders by id, so it never reads the `User` table. Rules 1, 3 and 4 are subqueries inside the photo query, answered by `(reporterId, photoId) WHERE OPEN`. There is no per-row query. Organizers pay one subquery for rule 4.

---

## 6. Blocks

| Endpoint                          | Result                                                    |
| --------------------------------- | --------------------------------------------------------- |
| `PUT /users/me/blocks/:userId`    | 200, `{ userId, name, username }`                         |
| `DELETE /users/me/blocks/:userId` | 204                                                       |
| `GET /users/me/blocks`            | 200, `{ items: [{ userId, name, username }] }`            |

- **Only someone you share an event with.** Anyone else gets the same 404 as a user id that does not exist, so the endpoint cannot be used to find out which ids are real. Blocking yourself is a 403 `CANNOT_BLOCK_SELF`. Organizers can be blocked like anyone else.
- **Both writes are idempotent.** Blocking twice returns the existing block (`ON CONFLICT DO NOTHING` on the unique pair, so two requests at once leave one row); unblocking someone who is not blocked is a 204.
- **Silent.** The blocked user is never notified, no response of theirs changes shape, and no error tells them apart from anyone else.
- **Symmetric in effect.** Photos uploaded by someone I blocked are gone from my list and single reads in every event, and mine are gone from theirs. A photo whose uploader's account was deleted (`addedById` null) matches no block.
- **Organizers are exempt in the events they organize.** They see every photo there, whoever blocked whom, because they have to moderate. The same person in an event they do not organize is filtered like anyone else.
- **Nobody is removed from anything.** Both users stay members, both can upload, and third parties see the photos of both. Removing a member is an organizer's decision, not a side effect of a block.
- **Both still see each other in the members list.** Hiding membership would confuse organizers and would leak anyway through member counts and other members' photos. The row is marked instead (next point), which is how Discord and WhatsApp treat blocked people in shared groups.
- **The participants list marks who I blocked.** Each row of `GET /events/:eventId/participants` has `isBlockedByCaller`, so the client can offer to unblock. It is loaded in the same query as the roster, and only ever from `blocksReceived WHERE blockerId = caller`: nothing in the API reveals who has blocked the caller.
- **An invite names the host, not their account.** The invite preview's `host.userId` is null unless the state is `ORGANIZER_BLOCKED_BY_CALLER`, where it is there to unblock them with. Someone deciding whether to join has no other use for it.
- Reports and blocks are independent. A blocked user can still be reported, and reporting does not block.

### Joining an event across a block

`POST /events/join` checks blocks between the joiner and the event's **organizers** (any organizer, not only the creator), in both directions, in one query. An organizer's block is checked **first**, before the event's state and before `EVENT_GALLERY_CLOSED`, so a blocked person can't learn anything about the event from the error code. Someone an organizer removed (see [Removing a member](#removing-a-member-and-bans) below) hears what anyone removed from the event hears, whatever else applies to them. The joiner's own block is explained last, after suspension and review, in the invite preview's order:

| Situation                                            | Result                                                                                                                                                                                                                  |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An organizer or the platform removed the joiner      | **403** with `code: REMOVED_FROM_EVENT`; the app says "You were removed from this event. Only an organizer can let you back in." It does not say who did it. They already know, so saying so reveals nothing. The answer is the same whatever else applies to them |
| An organizer blocked the joiner                      | **404**, the same `Event with invitation URL "…" not found` as a link that does not exist, even when the event is closed, suspended or under review. The block is never revealed to the person blocked                  |
| The joiner blocked an organizer                      | **403** with `code: ORGANIZER_BLOCKED_BY_CALLER` and "This event is organized by … you blocked. Unblock them to join." The joiner made the block, so explaining it reveals nothing, and the client can offer to unblock |
| Both blocked each other                              | 404, as in the second row                                                                                                                                                                                               |
| The joiner and an ordinary member blocked each other | Joins normally; the photo filter keeps the two apart                                                                                                                                                                    |

Existing memberships are not changed when a block happens later; an organizer who wants a blocked member out uses remove-member.

The invite preview (`GET /events/invites/:token/preview`, [EV-77](https://linear.app/mehrshadfb/issue/EV-77)) answers the same way before anyone joins. Its `state` is the code join would refuse with, so `ORGANIZER_BLOCKED_BY_CALLER` comes with the organizer the caller blocked (`host`), for the app to offer to unblock them. Otherwise the host it names is an organizer who can run the event (`WORKING_ORGANIZER`), so never one who is suspended. Join and preview check everything in the same order: an organizer's block, closed, removed, suspended or under review, the caller's own block, the member limit.

The invite web page reads `GET /events/invites/:token/public` ([EV-140](https://linear.app/mehrshadfb/issue/EV-140)), which needs no sign-in: it is for people who don't have the app. It returns the event's title, description, date, host name and whether the gallery is closed, and nothing else. Two things follow from having no caller:

- Bans and blocks can't be checked, so someone an organizer blocked can read those details if they hold the link. They still can't join or see a photo.
- An event that is suspended or under review is the unknown-link 404, because its title or description may be what was reported.

### Removing a member and bans

An organizer removes a member either with `DELETE /events/:eventId/participants/:targetUserId` or with `REMOVE_MEMBER` while resolving a report, and the platform with its own `REMOVE_MEMBER` (§8). All three run the same routine (`removeMemberInTransaction`), in one transaction, and none of them removes the event's last organizer (422 `LAST_ORGANIZER`). `DELETE …/participants` and the platform's verdict check that in the same transaction under a per-event lock (`assertNotLastOrganizer`). An organizer whose account is suspended or being deleted does not count as one who stays (`WORKING_ORGANIZER`). Nothing tells the other members that an account is suspended, so `LAST_ORGANIZER` doesn't say why the organizer they can see isn't enough. The app asks them to make one more person an organizer, which is the way on in every case:

1. The membership is deleted.
2. An `EventBan` row is recorded (event, member, the organizer or moderator who removed them). Removing someone again keeps the first record.
3. **The reports they filed in the event and that are still with the organizers stop counting.** Non-severe ones close as `DISMISSED`, `REPORTER_REMOVED`, by the remover; removing the reporter is the remover's judgment that their reports there no longer count, and it takes them out of the hide threshold (§5). Severe ones move to the platform (`severe_dismissed`), as a dismissal of them would, and what they hide stays hidden until the platform has looked. One about a moderator, severe or not, stays open and moves there too (§3). Reports already with the platform are left alone. A member who leaves on their own keeps their reports.
4. The remover chooses what happens to the member's photos in that event:

   | `photos`         | Effect                                                                                                                                                                                       |
   | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `KEEP` (default) | They stay until the gallery closes ([photos-architecture.md](./photos-architecture.md) §9). The API still credits the member; the app shows no name for someone who left                     |
   | `DELETE`         | Every photo they uploaded to the event is deleted. Reported ones keep their evidence and their reports follow §3, and the objects are purged after the commit (`event.member.photos_purged`) |

   An organizer's `DELETE` is decided with the event's row locked (`lockedMemberPhotos`), so a review, a suspension or the close either came first and counts, or waits for it:
   - under review or suspended, it is refused with 403 `EVENT_UNDER_REVIEW` or `EVENT_SUSPENDED`, and nothing changes. Removing the member with `KEEP` stays possible during a review;
   - once the gallery has closed, the member is removed and nothing is deleted, as when a member leaves: the photos still there are kept for the platform (§7).

   It is a query parameter on the participant route (`?photos=DELETE`) and a body field on `PATCH /reports/:reportId`, where it is only valid with `REMOVE_MEMBER` (400 otherwise).

**A ban is per event.** It only stops rejoining through the invitation link; nothing else about the account changes. Leaving an event on your own records no ban, so you can come back (as a viewer, if an organizer made you one: below). Leaving asks the member the same KEEP or DELETE question about their own photos. A ban across the whole platform is an account suspension, which only the platform can do (§8).

**Organizers manage bans,** the platform's removals included: no platform route lifts one. `GET /events/:eventId/bans` lists them newest first with each member's name and username. `DELETE /events/:eventId/bans/:userId` lifts one; it is idempotent, and the person is not re-added but can rejoin through the link.

A ban cascades with the event and with the banned account, and `bannedById` becomes null when the remover's account is deleted.

### Coming back after being made a viewer

**Someone an organizer made a viewer stays one if they leave and join again,** whichever invite link they use. An `EventViewerRestriction` row (event, member) remembers it, since the membership is deleted when they leave.

- **Written** when an organizer changes a participant or an organizer to viewer, in the transaction that changes the role. Someone who joined by the viewer link has no row, so the participant link makes them a participant.
- **Cleared** when they get another role: an organizer changes it, or the event is handed over to them ([account-deletion.md](./account-deletion.md) §6). It can be changed once they are back in the event.
- **A removal doesn't clear it.** Once the ban is lifted they come back as a viewer.
- **It only sets the role.** Bans, blocks, a closed gallery and the member limit work as for anyone else. The invite preview's `accessLevel` and the `event.joined` log line say the role really given.
- It cascades with the event and with the account; nothing of it is kept after either.

### Invite links and becoming an organizer

Every event has two invite links, **Participant** and **Viewer** (`EventInvite`). There is no organizer link: a link can be forwarded or leak, and an organizer can remove people and delete the event. **Someone becomes an organizer only when an organizer promotes a member** (`PUT /events/:eventId/participants/:targetUserId/access`). The last organizer can't be demoted (`LAST_ORGANIZER`).

- Promoting a member moves their OPEN reports to the platform (§3).
- `POST /events/:eventId/invites/:accessLevel/regenerate` accepts `PARTICIPANT` and `VIEWER`; `ORGANIZER` is a 400.
- Organizer links created before this rule were deleted by a migration. A leftover token reads as an unknown link (404).

---

## 7. Evidence, deletes and retention

Deletes waiting for moderation ([EV-106](https://linear.app/mehrshadfb/issue/EV-106)), evidence and retention ([EV-61](https://linear.app/mehrshadfb/issue/EV-61)) are built. The child-safety and intimate-image procedures are **Planned** ([EV-62](https://linear.app/mehrshadfb/issue/EV-62)).

**The rule:** nobody can make a report, or what it is about, disappear before it has been judged. Users can still delete their own things whenever they like: the content is hidden from everyone at once, and only the evidence copy stays, locked away.

### Deletes wait for moderation

- **An event with OPEN reports, or under review, can't be deleted.** `DELETE /events/:eventId` answers 403 with `EVENT_HAS_OPEN_REPORTS` or `EVENT_UNDER_REVIEW`.
  - Organizers can clear photo and member reports in `ORGANIZERS` themselves.
  - Everything else waits for the platform.
  - Deactivating stays allowed: it frees the host's place, and the gallery closes within a day.
- **Organizers can't delete other members' photos in an event under review or suspended.** `DELETE /photos/:photoId` answers 403 `EVENT_UNDER_REVIEW` or `EVENT_SUSPENDED` (suspension checked first) unless the caller uploaded the photo. The uploader's own delete goes through, as everywhere: the photo is hidden at once and a reported one keeps its evidence copy. An organizer's delete holds the event row until the photo's file is gone, and so does a join until the member is added: a suspension or review either comes first and refuses them, or waits for them to finish.
- **The close job keeps every photo of an event under review or suspended** until the platform lifts the review or restores the event: a suspension can turn out to be wrong. It already keeps photos with OPEN reports (built). It checks again, with the photos locked, right before it deletes them, so a report, review or suspension that arrives in between keeps them. The next sweep removes them once nothing holds them ([photos-architecture.md](./photos-architecture.md) §12).
  - **The gallery still closes on time**, with its photos hidden from everyone. Restoring a suspended event gives back the days its gallery lost and opens it again with its photos ([event-quotas.md](./event-quotas.md)). A gallery that stays closed, and one whose review ends after its closing date, is emptied by the next run.
  - **A suspension has no end of its own**, so neither has keeping the photos. An event that was suspended with its organizer's account stays suspended when the account's suspension is lifted, until someone restores or deletes it (§8). `GET /admin/events?status=SUSPENDED` lists them.
  - **What people delete themselves still goes:** an uploader's own photo, the photos of an account that is deleted with them, and a suspended event whose only member deletes their account.
- **Account deletion is never refused**, but it no longer deletes a sole organizer's event that has OPEN reports or is under review. Such an event is left with no members, for the platform. Once its last report closes and its review is lifted, the daily evidence job deletes it like any event delete: the rows first, then its photos and cover through the normal purge, which copies every reported object to evidence (`MemberlessEventPurgeService`, `event.memberless.deleted`). The platform may also delete it sooner (§8). An event without pending moderation is deleted with the account, as today.

### Evidence

- **A snapshot is written with every report**, in the same transaction (`EvidenceService.writeSnapshot`). `ReportEvidence` holds the reported object's key (the photo, the event's cover, or the profile picture the reported member had), its type and size where they are known, and the subject's id and username at that time. It has no foreign keys to them, so it outlives the photo and the account. The key is checked with the row that names it locked until the report is saved (`isAsRead`), so the snapshot always names the current file, and a change of it comes after the report.
- **Quarantine instead of purge.** Before any path deletes an object a report is about, it copies the object to `evidence/{reportId}/{original key}` and points the snapshot at the copy, with the SHA-256 S3 computes while copying (`EvidenceService.preserveBeforeDelete`). Every photo, cover and profile picture delete goes through it (`PhotoPurgeService`, `PhotosService.deletePhoto`, a verdict's photo delete, `ImageUploadService` replacing or removing a cover or profile picture). That covers deletes by:
  - the uploader or an organizer;
  - a member's removal or departure;
  - account deletion;
  - the close job;
  - a verdict.

  The copy never blocks the user's delete. If it fails, the original object is kept (a photo with its thumbnail and display copy), `report.evidence.copy_failed` fires, the orphan reconciler leaves the object and its copies alone, and the daily evidence job retries the copy, then deletes the original and its copies. It retries for as long as S3 doesn't answer or refuses. When S3 says that the original no longer exists, the copy is given up: `report.evidence.copy_failed` fires one last time, the photo's thumbnail and display copy are deleted, and the report stays without a copy. Staff then see that there is no photo (`EVIDENCE_NOT_AVAILABLE`), and it no longer counts among the copies with another try to come.

- **Evidence counts toward nobody's gallery storage**, and the orphan reconciler treats `evidence/` as owned by the snapshots (`EvidenceOrphanSource`). It never deletes a copy without a snapshot: it reports it, and a person decides ([alerting.md §3](../api/docs/alerting.md#3-events-to-alert-on)).
- **Evidence is locked away.** The `evidence/` prefix gets the protections in [photo-privacy.md](./photo-privacy.md): no human reads except through the platform's review (§8). That review streams the object through the API (`GET /admin/reports/:reportId/evidence`), so every read is one request by one moderator, logged and alerted as `report.evidence.viewed` (a page for child safety). Any other read of the bucket by a person raises the CloudTrail alert. The bucket policy, the KMS key and the CloudTrail rules cover the whole bucket, so they cover `evidence/` with no Terraform change; the API's `s3:GetObject` and `s3:PutObject` are what `CopyObject` needs.
- **An intimate image is not kept once removed.** When a `NON_CONSENSUAL_INTIMATE_IMAGE` report is actioned, every evidence copy of that image is deleted, and only the hash and metadata are kept (`EvidenceService.discardImages`). Keeping a copy would undo the removal the person asked for.
  - **Under every report, not only that one.** An ordinary report on the same photo has a copy of its own. Reports about the same object or the same hash lose theirs too: for any other reason, in other events, on a photo or a cover, closed long ago or still OPEN. An OPEN one stays OPEN, since it is another complaint, and is decided without the image.
  - **Two exceptions.** A report under a running hold keeps its copy: when that hold is released, the copy is deleted at once, and when it lapses, by the next daily evidence job. A `CHILD_SAFETY` report always keeps its copy, for the authorities.
  - **The daily evidence job looks for what is left:** a copy whose delete failed, one whose hold lapsed, and one made after the removal. It tries again every day until they are gone.

### Retention

| What                                          | Kept for                                                  | Then                                                                                                                                |
| --------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Reports and their evidence                    | 1 year after the report closes (`REPORT_RETENTION_DAYS`)  | Purged by the daily evidence job (`MODERATION_EVIDENCE_JOB_ENABLED`, opt-in like the other jobs that delete from S3), objects first |
| A report under a hold                         | Until `holdUntil`                                         | Purged as above                                                                                                                     |
| An OPEN report whose target is gone, not held | `REPORT_RETENTION_DAYS` after filing (the ceiling)        | Closed by the evidence job as `TARGET_GONE` (`PHOTO_DELETED`, `ACCOUNT_DELETED` or `EVENT_DELETED`, by `SYSTEM`), then kept and purged as a closed report |
| Child-safety reports to NCMEC or the police   | 1 year from the submission (`holdUntil`), longer if asked | Purged as above                                                                                                                     |
| Hash and metadata of a removed intimate image; no copy of it, under any report (above) | 1 year after closure, to block identical re-uploads       | Purged as above                                                                                                                     |
| A removed child-safety image: hash, metadata and evidence copy | 1 year after closure, or while held if longer; the hash blocks identical re-uploads all that time | Purged as above                                                                         |
| `note`                                        | As its report                                             | Never logged ([logging-conventions.md §3](../api/docs/logging-conventions.md#3-redaction--pii-the-non-negotiable-rule))             |
| A deleted subject's username on evidence      | Nulled at account deletion; kept only while a `CHILD_SAFETY` or `LAW_ENFORCEMENT` hold runs | Nulled by the daily evidence job once the hold ends                                                                  |
| Who used to organize a reported event (`ReportFormerOrganizer`) | As its report, or until their account is deleted | Deleted by cascade; nothing is kept |
| What moderators did (`AdminAuditEntry`, §8) | For good, with no maximum yet: pending the legal review in [EV-62](https://linear.app/mehrshadfb/issue/EV-62) | Nothing deletes an entry. It holds ids and no personal details, so it says nothing about someone whose account is gone |
| Blocks                                        | Until unblocked, or either account is deleted             | Deleted by cascade; nothing is kept                                                                                                 |
| Event bans                                    | Until an organizer lifts them, or the event is deleted    | Survive account deletion on the tombstone (`CarriedBan`) and come back on a sign-in with the same identity ([account-deletion.md §6a](./account-deletion.md#6a-what-happens-to-the-accounts-data)) |
| Being made a viewer (`EventViewerRestriction`) | Until their role changes, or the event or account is deleted | Deleted by cascade; nothing is kept                                                                                                                                                                |
| Account deletion tombstones                   | 30 days; with a suspension or a ban, at least 1 year after the deletion and while any report about the account is kept | Purged by the account-deletion reconciler ([authentication.md §6](./authentication.md#6-tombstones))                     |

- **A hold** (`holdUntil`, `holdReason`) stops the purge. Only the platform sets one: for a child-safety report, a law-enforcement preservation request (18 U.S.C. §2703(f), 90 days, renewable), or legal advice. `until` must be in the future and at most 3 years away (400 otherwise); renew a longer one when it comes due. A report sent to the authorities stays held at least a year from `authorityReportedAt`, whatever is set or released. Setting or releasing a hold and deleting the report or its evidence take turns on the report's row: a hold that is answered with success is kept, and one on a report the purge just took answers 404. The daily evidence job logs `report.hold.lapsed` for holds that ran out in the past day, so each is reviewed before the purge takes it.
- **Why one year.** US law makes a CyberTipline report a request to preserve its contents for 1 year (18 U.S.C. §2258A(h), REPORT Act). Canada asks for 21 days today, rising to 1 year under the Protecting Victims Act (S.C. 2026, c. 19, not in force yet). A year also covers repeat-offender history. PIPEDA and Law 25 ask for a fixed, documented maximum, and this is it.
- **The privacy policy says so** ([everglow.social/en/privacy](https://everglow.social/en/privacy#retention), `landing/src/messages/en/legal/privacy.ts`): reported content and reports are kept for up to a year after the report closes, and longer under a legal hold.
- The periods are pending the legal review in [EV-62](https://linear.app/mehrshadfb/issue/EV-62).

### Child safety

A `CHILD_SAFETY` report is handled only by the platform, by the runbook in [EV-62](https://linear.app/mehrshadfb/issue/EV-62):

1. It **pages**, and a 1-year hold starts at once.
2. The reviewer looks only as far as needed to judge it, through the logged review (§8), and never copies or forwards it.
3. Apparent child sexual abuse material is reported to the **NCMEC CyberTipline** "as soon as reasonably possible" (18 U.S.C. §2258A), and to **Cybertip.ca and the police** for Canada (S.C. 2011, c. 4). The reference number goes in `authorityReference` and the submission date in `authorityReportedAt` (it can't be in the future). `holdUntil` becomes the later of the current hold and the submission date plus 1 year, so recording a report never shortens a hold.
4. The photo is removed and the account suspended (§8). Nothing tells the account why, so nothing prejudices an investigation.

**Known images stay off** ([EV-239](https://linear.app/mehrshadfb/issue/EV-239)). The same SHA-256 matching as for intimate images (below) applies, with a stricter rule for which reports count:

- **Which reports count.** A `CHILD_SAFETY` report `ACTIONED` by the **platform** as `PHOTO_REMOVED`, or on a **photo** as `MEMBER_REMOVED` (`REMOVED_IMAGE_REPORTS` in `api/src/moderation/evidence/identical-copies.service.ts`). A match pages and holds about the person who uploaded it, so a verdict that never judged the image doesn't count:
  - a report closed because the platform deleted the whole event (`EVENT_DELETED`);
  - a report about an event or a person that closed because they were suspended, removed or gone.

  To mark an image as known, remove the photo with `REMOVE_PHOTO` (or `REMOVE_MEMBER` on that photo's report) before deleting its event.
- **Identical copies go with it.** When the platform actions such a report, every READY photo with the same hash, in any event, and every event cover and profile picture with it is removed as an intimate image's copies are (below).
  - Each copy gets its own `CHILD_SAFETY` report: no reporter, whoever uploaded the copy as the evidence's subject, `ACTIONED` / `PHOTO_REMOVED` by the same moderator, with an evidence snapshot and the hash.
  - That report is **held for a year from the copy's removal** (`holdReason: CHILD_SAFETY`), or longer if the original is held longer.
  - Its object is copied to `evidence/` before it is deleted, and **the copy is kept**: only intimate images lose their evidence copy.
  - Each copy's report **pages** (`report.escalated`, `child_safety`, §9). The copy is already gone, but its uploader is someone the platform has to look at, report to NCMEC or Cybertip.ca (step 3) and perhaps suspend (step 4). Nothing about them is decided automatically.
  - Organizers never see these reports, since `CHILD_SAFETY` is platform-only (§2).
- **The same bytes are refused** for as long as the report is kept (a year from closing, or longer while held). Confirm, of a photo, a cover or a profile picture, answers the same 422 `PHOTO_REJECTED_MATCHES_REMOVED_IMAGE` as for an intimate image, with the same message, so the answer never says which kind of image matched. The app says only that the image can't be added, and nothing tells the account why (step 4).
- **The hash backfill applies the same match** to the images it hashes, and removes them as identical copies, held and paging as above.
- **An OPEN report matches nothing.** Its photo is already hidden from everyone (§5). The bytes are refused once the platform has judged them.

Google Play also expects a public child-safety standards page and a named child-safety contact in Play Console. The page is [everglow.social/en/child-safety](https://everglow.social/en/child-safety), with `safety@everglow.social` as the contact ([EV-203](https://linear.app/mehrshadfb/issue/EV-203)); naming the contact in Play Console is the owner's task.

### Intimate images: the TAKE IT DOWN Act

From May 19, 2026, a platform that hosts user content must remove a non-consensual intimate image **within 48 hours** of a valid request from the person shown, and make reasonable efforts to remove identical copies (47 U.S.C. §223a).

- **In the app**, the request is a `NON_CONSENSUAL_INTIMATE_IMAGE` report. It hides the image from everyone at once (§5), pages, and starts the 48-hour clock: `removalDueAt` is set to the filing time plus 48 hours. While the report is OPEN, the hourly check pages once at 36 hours (`report.removal_due_soon`) and once at 48 hours (`report.removal_overdue`), §9.
- **Outside the app**, the person may not be a member, or may not have an account. They email what the Act asks for: a signature, enough to find the image, a statement that it was shared without consent, and contact details ([the takedown page](https://everglow.social/en/takedown) lists it). A moderator joins the event with its invite link and reports the photo, and another one decides ([the runbook](../api/docs/moderation-runbook.md#a-request-by-email)). A form on the website may come later.
- **Identical copies** are found by SHA-256 across all events and removed with it ([EV-201](https://linear.app/mehrshadfb/issue/EV-201)):
  - **Every photo records its hash at confirm** (`Photo.sha256`): the API streams the original from S3 once ([uploads.md](./uploads.md#the-photos-hash)). Photos from before, and any whose read failed, are hashed by the hourly backfill job (`PHOTO_HASH_BACKFILL_ENABLED`, opt-in like the other jobs that delete from S3, `PHOTO_HASH_BACKFILL_BATCH_SIZE` a run).
  - **Covers and profile pictures record theirs too** (`Event.coverSha256`, `UserDetails.avatarSha256`), written with the image's key, and the same backfill job hashes those without one. A copy that is a cover or a profile picture leaves its event or profile, in one transaction with its own report: about the event for a cover, and about the person for a profile picture, which belongs to no event (`eventId` null, `eventTitle` "Profile picture"). The organizers and the person see no image there, as when a cover is removed, and nobody is sent a notification. The OPEN intimate-image reports on that same cover, or on that same profile picture in every event, close with it when it was removed as an intimate image; other reports about the event or the person stay OPEN.
  - **The saved hash of a cover or profile picture only finds the candidates.** Right before one is removed, by a verdict, confirm, the backfill or the evidence job, its file is read and hashed again. When that hash is another one, it is saved and the image stays: a server version from before the hash was saved writes only the key, which leaves the hash of the earlier image. When the file can't be read, the image stays too (`report.identical_copies.check_failed`), and the daily evidence job tries again. Nothing is filed and nobody is paged before this check.
  - **When the platform actions an intimate-image report**, `EvidenceService.discardImages` asks `IdenticalCopiesService` first. It takes the hash S3 computed while quarantining the image (or hashes the kept original when that copy failed) and finds every READY photo with it, in any event. Each copy gets its own report, written already actioned by the same moderator with the same hold, with an evidence snapshot; its OPEN reports close as the verdict; and its row is deleted in the same transaction. Deleting the row is the hide: the copy is gone from lists, counts and thumbnails at once, as any removed photo is. Its object then goes through `preserveBeforeDelete` under its own report, and the evidence copy is discarded like the original's, keeping the hash. If the image can't be hashed at the verdict (S3 is down), it is kept, out of everyone's sight, until the daily evidence job copies it; that records the hash, and the job then removes the identical copies and discards the image. An image already gone from storage can't be hashed: `report.evidence.hash_lost`.
  - **A copy that was missed doesn't stay up.** Each of those finds a copy once, so a removal that fails (a database error, or two jobs at once) would leave it for good. The daily evidence job looks for READY photos, covers and profile pictures with the hash of any removed image and removes them (`report.identical_copies.found_late`). Removals take turns with verdicts in the copies' events, then lock those events and the photo rows (§9), so two of the same image never block each other or write two reports for one copy. A removal and a delete of one of those events don't block each other either. `report.identical_copies_removed` logs the report and a count.
  - **The same bytes are refused for as long as the report is kept**: confirm answers 422 `PHOTO_REJECTED_MATCHES_REMOVED_IMAGE` for a hash that matches an actioned intimate-image report closed within `REPORT_RETENTION_DAYS`, or still held. That goes for photos, covers and profile pictures alike. The app says only that the image can't be added. The backfill applies the same match to the images it hashes, and removes them as copies.
  - **The hash lives with the report.** It is on the report's `ReportEvidence` row, which the retention purge deletes with the report; a copy's report is purged on the same clock. A live photo's own `sha256` is just a fact about that photo, and goes with it.
  - Only identical bytes match. A re-encoded, resized or cropped copy has another hash; near-duplicate (perceptual) matching is out of scope.
- The privacy policy and the website describe the process in plain language.

Whether the Act covers invite-only galleries is uncertain; we follow it anyway.

---

## 8. Platform tools

Built ([EV-59](https://linear.app/mehrshadfb/issue/EV-59), [EV-58](https://linear.app/mehrshadfb/issue/EV-58)). The procedures are in [moderation-runbook.md](../api/docs/moderation-runbook.md).

Platform moderators are staff: rows in `Staff` with the role `MODERATOR` or `ADMIN` that aren't disabled, added and changed only in the database. An admin can do everything a moderator can, and nothing is an admin's alone yet, so "moderator" below means both. Neither role excuses anyone from the rules about their own case. Which roles count is said in one place, `platform-team.ts`. Their endpoints sit under `/admin`, which takes only the admin dashboard's tokens once it has an Auth0 application ([authentication.md §2.2](./authentication.md#22-whose-tokens-each-route-takes)), behind `PlatformModeratorGuard`, which reads `Staff` on every request: anyone else gets 403 `PLATFORM_MODERATOR_ONLY`. Every action is audit-logged with the staff id, and every closure records `closedByRole = PLATFORM`.

**Staff and app users are in two tables.** `Staff` is for whoever acts for Everglow, `User` for whoever uses the app for themselves. Staff don't need an account in the app, and being suspended or deleted there doesn't take their access away.

- **Who acted has a column for each.** `Report.resolvedByStaffId` and `EventBan.bannedByStaffId` name the staff member, `Report.resolvedById` and `EventBan.bannedById` the app user, and the database refuses a row with both, or a report with the one its `closedByRole` doesn't go with. `who-acted.ts` is the only place that picks the column. A ban from before there was `Staff` still has the moderator's user id in `bannedById`, because nothing on it says in which capacity they gave it.
- **Staff are disabled (`disabledAt`), never deleted**, so what they decided keeps its name.
- **A moderator's own account is found by the sign-in** (`findAccountIdsOf`): `Staff.providerSub` and `User.providerSub` are the same Auth0 id when the same Google account is used for both. Nobody has to enter that the two belong together, so nobody can leave it out. An account they deleted counts while its tombstone is kept. **Someone who uses the app with another sign-in isn't recognised**, so for them the rules about their own case depend on them saying so.
- **Everyone who had a role on their app account**, as it was before, was copied with their user id as their staff id, since the audit log names them by it and can't be changed. Nobody else's two ids are the same.

What they can do:

- **See the platform queue** across events, oldest first, with the escalation reasons, the reporter and the evidence summary (`GET /admin/reports`, `GET /admin/reports/:reportId`). They can also see any event's `ORGANIZERS` reports. The list filters by queue, status, reason, event, who filed a report and whom it is about, and searches by event title or report id. `sort=TIME_LEFT` puts child safety and intimate images first, then whatever is due soonest; `sort=RECENTLY_CLOSED` starts with the last one closed. Each report says when its time runs out (`dueAt`, from `dueAtOf`): an intimate image's `removalDueAt`, otherwise 24 hours after it reached the platform, and in the organizers' queue 24 hours after filing. Both leave an audit line with the moderator's id and the ids of the reports shown (`report.listed`, `report.viewed`).
- **Look up an account** (`GET /admin/users`): by a part of its username, or by its id, with a filter for suspended accounts and those being deleted. One account (`GET /admin/users/:userId`) comes with its events and roles (`/events` has the further pages), its bans, and counts of the reports and blocks it made and received, but not who blocked it or whom it blocked. Lookups change nothing, and answer without email addresses, sign-in ids or photos. Each one leaves an audit line with the moderator's id and the ids shown (`user.listed`, `user.viewed`, `user.events.listed`), without what was typed, which can be a person's name.
- **Look up an event** (`GET /admin/events`): by a part of its title, or by its id, with filters for its moderation status and its gallery's state. Each one comes with its longest-standing organizer, its open reports counted, and its limits and usage as the app shows them ([event-quotas.md](./event-quotas.md)). The cover, the description, the photos and the invite links are not in it. One event (`GET /admin/events/:eventId`) adds its schedule, its open reports by queue, its organizers and its members with their roles and the day they joined (`/members` has the further pages). Someone whose account is being deleted is still among them, unlike in the app. Logged like an account lookup (`event.listed`, `event.viewed`, `event.members.listed`).
- **Close any report** with the organizer verdicts (`PATCH /admin/reports/:reportId`, `ReportsService.resolveAsPlatform`). The same shared routines run, so there is no second path that deletes photos. On a photo that is already gone, `REMOVE_PHOTO` upholds the reports, found together by their snapshot. A report about the event itself takes `DISMISS`, or `REMOVE_PHOTO` when it is an intimate-image one (§4). On a report about a person, `REMOVE_PHOTO` removes the profile picture it keeps (§5). `UPHOLD` closes a report about a member or an event as right once they have been dealt with, if it is for child safety or about a moderator (§3). Removing an intimate image deletes its evidence copies and keeps the hash (§7). `REMOVE_MEMBER` keeps reports on photos that stay OPEN (§3), settles the removed member's own reports (§6), and refuses the event's last organizer (422 `LAST_ORGANIZER`): suspend or delete the event instead.
- **Review evidence** (`GET /admin/reports/:reportId/evidence`): the photo while it exists, its quarantined copy after. The API streams the image itself with `Cache-Control: no-store` rather than handing out a link, so nothing can be forwarded and each look is logged with the moderator's id (`report.evidence.viewed`, a page on a child-safety report). It is on the `sensitive` rate limit tier, and a closed report's evidence opens only while the report is held (403 `EVIDENCE_REPORT_CLOSED`).
- **Suspend an account** (`POST /admin/users/:userId/suspend`, and `/unsuspend`). `User.suspendedAt` makes every request answer 403 `ACCOUNT_SUSPENDED` (`JwtAuthGuard`), except reading and deleting the account (`@AllowSuspended()`), so the person can see why and can still leave. `GET /users/me` returns `suspendedAt`. Suspending closes the account's OPEN member reports as `ACCOUNT_SUSPENDED`, except the child-safety ones, which are then upheld on their own (§3), and the intimate-image ones: each is about the profile picture, and upholding it removes every identical image for good (§7), so a suspension for something else must not decide it. Reports on its photos stay open, since closing them would show the photos again; the platform removes those with its verdicts. Its events keep running for their other organizers. An event left with no organizer who can run it is suspended too, and stays suspended until restored: one the account organized alone, or whose other organizers are suspended or deleting their accounts. The check takes turns with leaves, removals and account deletions (`lockOrganizers`), so two of them at once can't leave an event running with nobody in charge. Lifting an account's suspension makes it count as an organizer again; its events are restored one by one. A suspension outlives the account's deletion, and the deleted account's id still lifts it: from the tombstone, or from the new account once the person has signed in again ([account-deletion.md §6a](./account-deletion.md#6a-what-happens-to-the-accounts-data)). A new account that was suspended for something else stays suspended, and the old id answers 404. The app account of a moderator or admin, the caller's included, can't be suspended (403 `CANNOT_SUSPEND_MODERATOR`): it would look as if that kept them out of `/admin`, and it doesn't. Disable them first ([moderation-runbook.md](../api/docs/moderation-runbook.md)).
- **Delete an account for the person it belongs to** (`DELETE /admin/users/:userId?photos=KEEP|DELETE`), when they ask for it and can't use the app. It is the app's own deletion ([account-deletion.md](./account-deletion.md)), so reports, holds, events and photos end up the same, and `photos` is required there too. The entry in the audit log is saved in the same transaction that starts the deletion, so it is there also when the hourly job has to finish it. Going on with a deletion that stopped halfway adds no second one, and none when the person had started it. An account that is being deleted at that moment answers 204, without an entry. The app account of a moderator or admin, the caller's included, can't be deleted here (403 `CANNOT_DELETE_MODERATOR`): disable them first. How to make sure who is asking is in the [runbook](../api/docs/moderation-runbook.md#someone-asks-by-email-to-delete-their-account).
- **Suspend, restore, fix or delete an event** (`POST /admin/events/:eventId/suspend`, `/restore`, `PATCH /admin/events/:eventId`, `DELETE /admin/events/:eventId/cover`, `DELETE /admin/events/:eventId`).
  - A suspended event stays in its members' lists as `status: "SUSPENDED"`, with its title. Its invite doesn't name it to anyone else: the preview's `title` and `host` are null, whatever its `state`, and the app shows only that it is suspended. Its photos, cover and description are hidden from everyone, and it is read-only: joining, uploading, every organizer change, deleting the event and deleting another member's photo answer 403 `EVENT_SUSPENDED`. An uploader can still delete their own photo (§7). Reading its bans and deactivating it still work, so the host's place can be freed. Suspending closes its reports about the event itself as `EVENT_SUSPENDED`, except child-safety ones and those about a moderator (§3), and intimate-image ones (§4), which need their own verdict.
  - Its photos are kept for as long as it is suspended, also when its gallery closes meanwhile (§7).
  - Restoring lifts the suspension and dismisses its reports about the event itself, with the same exceptions. The review ends with it only when no report about the event is left OPEN. Otherwise the event comes back under review until the last one is decided: without that, nothing would keep its photos once the gallery closes (§7). The gallery gets back the days the suspension took (`giveBackSuspendedDays`), and opens again if it closed meanwhile. `GET /admin/events/:eventId` says the closing date it would get before (`galleryClosesAtOnceRestored`), and the audit log keeps the new one.
  - A fix changes the title, or removes the cover (its evidence copy is made before the object goes). Staff don't see the description, so they can't change it: a suspension hides one that breaks the terms. The cover's object is deleted last: if S3 refuses, the cover is gone from the event all the same, `event.cover_object_retained` is logged, and the orphan reconciler deletes the object.
  - A deleted event goes whatever its state, with its OPEN reports closed first as `EVENT_DELETED`, except the child-safety ones and those about a moderator (§3), and intimate-image ones about a member, whose profile picture outlives the event.
- **Lift a review** (`POST /admin/events/:eventId/lift-review`) and close event reports with `DISMISS`. Both say first what they would delete, and are refused when that has grown (above). Dismissing the last OPEN event report lifts the review too (§4).
- **See how moderation is doing** (`GET /admin/metrics/safety`): reports by reason and outcome, how many were decided within 24 hours of reaching the moderators, and how many intimate images within the legal 48 (§7), with those that are open and overdue now. Counts only, read from the reports ([usage-numbers.md](usage-numbers.md)). The split by reason leaves out reports about the moderator who asks, and says how many those are.
- **Set and release holds** (`PUT`/`DELETE /admin/reports/:reportId/hold`), and record a CyberTipline or police reference (`PUT /admin/reports/:reportId/authority-report`). That stores `authorityReportedAt` and holds the report at least a year from the submission (§7). `GET /admin/reports/:reportId` shows both, and an intimate-image report's `removalDueAt`.

**A moderator decides from what their page showed.** A page stays open while others work, so an action says which values it was based on, and the API compares them with what is so now, under the lock that keeps them so. When one has changed it does nothing and answers 409 `CHANGED_SINCE_SHOWN` (`assertAsShown`): otherwise an old page would undo a colleague's work and say that it succeeded.
- **Setting and releasing a hold** carry the report's status, its hold and when it went to the authorities. A release can delete an intimate image's last copy (§7), and a new hold replaces the one before, which may have been longer. A hold can still be made shorter on purpose, from a page that shows it.
- **Recording a report to the authorities** carries the number and date that were there before, or null. A typo can still be corrected: send the number that is there now. The audit log says that a number was replaced (`referenceReplaced`), never which.
- **Restoring an event and ending its review** carry the event's suspension and review, or its review alone, and what the page said would be lost.
- **No report is dismissed that was filed after the page was opened.** A restore dismisses every report about the event, and a dismissal every report on the same photo or member. So both carry when the newest of those was filed (`newestEventReportAt` on the event, `newestTargetReportAt` on the report), and are refused when one was filed since (`assertNoNewerReport`). A report that is being filed at the same moment is waited for. Fewer reports than the page showed stop nobody, and neither does one the decision leaves OPEN, such as one about child safety or a moderator (§3): nobody dismisses it unread. Both dates are null for a moderator who has to leave the decision to another one (below). A suspension is not held to this: it closes the reports filed since as upheld, not as dismissed.
- **Lifting an account's suspension** carries when it was suspended, so an old page doesn't lift one given since for something else. That holds too when the account was deleted while the page was open: the deletion, and a sign-in after it, keep the suspension's time. A deleted account has no page of its own: its id is sent with null, which lifts whatever suspension it left.
- **Suspending an event or an account** carries no state. It only ever means "this isn't suspended", so doing it twice changes nothing, keeps the first suspension's time, and is recorded once.
- **Changing a title** carries the title that is there, and removing a cover its `coverVersion`. `GET /admin/events/:eventId` has that instead of the cover: it changes when the cover does, and nobody can work out the object's key from it (`coverVersionOf`). So an organizer's new title stays, and so does a new cover that no moderator has judged.
- **Never more lost than the page said.** Some decisions end the last thing that keeps photos after the gallery has closed, or that keeps an event nobody is in (§7). `GET /admin/events/:eventId` says what a restore, an ended review and a suspension would delete soon after (`lossIfRestored`, `lossIfReviewEnds`, `lossIfSuspended`: how many photos, and whether the event itself goes), and `GET /admin/reports/:reportId` what a dismissal would (`lossIfDismissed`). The decision carries that back, and is refused with the same 409 when it would now delete more, because the gallery closed or the last member left meanwhile (`assertNoMoreLost`). Losing less than the page said stops nobody. A report the decision leaves OPEN, and the review it keeps up, go on holding back what they held, and so aren't part of the loss. A suspension keeps an event's photos, but it closes the reports about the event, and those may be all that keeps one nobody is in. It can also be made from a report's page, which doesn't show the event: that request says nothing about a loss, and is refused when there would be one. The losses are null for a moderator whose own case it is (below).
- **Only the values the decision depends on are compared.** Anything else may have changed. They are required, except the loss of a suspension, so a client that doesn't send them is refused with 400.
- **The 409 says who was first**, and when (`lastChange`), when the audit log shows for certain that a moderator changed it. It is null when an organizer, time or Everglow itself may have done it, or when the change came from a report about the moderator who asks. A changed title never names anyone, since organizers change them too.
- **The same request twice is done once.** A browser sends a request again when its connection drops. When the same moderator has already done exactly this and it is still so, the answer is the same success as before, with no second audit entry. That goes for a restore too when a report it left OPEN keeps the review up.
- **The rule about a moderator's own case comes first** (below). A report about them answers 403 before anything is compared.

**Whoever is part of a case steps back.** As with organizers (§3), no moderator decides their own case, without exception:

- **A report** is the moderator's own when the verdict would close one they filed (not one it leaves open, §3), one about them or their photo, or one about an event they organize or used to (below). The verdict answers 403 `CANNOT_RESOLVE_OWN_REPORT`.
- **An event** is, for every action on it (suspend, restore, fix, remove the cover, delete, lift the review), when they organize it, organized it while there was a report about it that wasn't dismissed, or have an OPEN report about it. For a delete, any OPEN report in the event that they filed counts, since the delete takes away what it is about. Any report about them in the event counts too, whatever it is about and also once it is closed: if only one about the event did, a refusal would tell someone who no longer organizes it what kind theirs is. **Only a dismissed one doesn't**, of any kind: nothing was wrong, so it takes nothing from whom it was about, someone who used to organize the event included. A verdict on a report about the event is a decision on it as well, and follows the same rule.
- **An account** is, for its suspension or deletion, when they have an OPEN report about it. Event and account actions answer 403 `CANNOT_DECIDE_OWN_CASE`.

**When every moderator is part of it, the case waits until there is a moderator who isn't.** The owner adds a third person as staff with one command, and it works from their next request ([moderation-runbook.md](../api/docs/moderation-runbook.md)). `nobodyFree: true` on a `report.escalated` line at filing and on the two removal-deadline lines says that this is needed (`isNobodyFree`, §9). It counts what the verdict would close (§3): a report on a person's profile picture counts the ones on the same picture in every event, one on a photo that is gone the ones that keep the same photo, and one about a member whose event is gone only itself. **For a child-safety or intimate-image report, a moderator is free only when they can give both answers**, that it is right and that it is wrong. Lifting an account's suspension settles no report, so it stays open to every moderator.

**While a report about a moderator is open, they can't suspend or delete any account.** They must not act against whoever reported them. A refusal for that one account would tell them who it is, so it is the same for all of them:

- **Suspending or deleting an account** answers 403 `OWN_REPORT_WAITS`, whoever the account is. That comes first, before the account is even looked up. An account that doesn't exist, is suspended already or belongs to a moderator gives the same answer, and nothing is written to the audit log.
- **Removing a member with a verdict** answers the same in the event the report is about, since a removal can close the reports that member filed there (§6). It does so for every member of the event. Members of other events can be removed.
- **It says only what they know already:** `aboutCaller` in `GET /admin/reports` lists the report, and says that it waits.

**Someone could report a moderator only to stop them.** This is what it costs, and how it ends:

- They can still remove photos, dismiss reports, suspend, restore or delete other events, remove members of other events, hold evidence and lift suspensions. Whatever hurts people right now can be stopped without suspending an account.
- Any other moderator who is no part of it can suspend the account in question, and can end it for the reported one by deciding the report. They don't have to wait for the organizers: they can decide a report that is still in the organizers' queue.
- Two moderators who are both reported can decide each other's report when neither filed it, and are both free again.
- A reporter has one open report per target and a daily limit, and can't report the same thing again right after a dismissal (§2). Once the report is decided, their account can be suspended like any other, by the moderator they reported too.

**A report about a moderator stays shut to them.** It is about them when it names them or their photo, or when it is about a cover they set or an event they organize or used to (below), whether it is OPEN or closed.

- **Opening it**, looking at its evidence, setting or releasing its hold and recording a police reference answer 403 `CANNOT_HANDLE_OWN_REPORT` (`assertNotAboutModerator`). Any moderator it is not about may do these, the one who filed it included; deciding it is for someone who is no part of it.
- **In `GET /admin/reports`** it comes apart from the others, under `aboutCaller`: its id, status and age, and `waitsForAnotherModerator`, which is always true. `removalDueAt` is always null there. A replaced report isn't an outcome of its own (§2), so it has the status of the one that replaced it, here, in the counts on their own account's page and on the Safety page, and wherever a decision asks whether a report about them is open. Who filed it, the reason, the note and the evidence are left out. They come with the first page and take no place in any. All of them are listed whatever queue was asked for: child safety goes to the platform at once and the rest a day later or never, so the queue would tell what a report is about. A list filtered by reason, reporter, subject or search leaves them out altogether: finding one under a reason would tell the moderator the reason.
- **The answer never says what kind it is.** The check comes as soon as the report is read, so every verdict and every other request gets the same 403, whatever it is about and whether it is closed. The open reports of an event and on the Safety page are counted without it. A moderator's own account counts every report about them, those about an event they organize too.
- **What a decision would delete or dismiss** is null exactly when it is their own case (`isOwnEvent`): `lossIfRestored`, `lossIfReviewEnds`, `lossIfSuspended` and `newestEventReportAt` on an event, and `lossIfDismissed` on a report about it. Every open report keeps its own photo, or the event nobody is in, so the numbers would say what theirs is about. On a report about them, `lossIfDismissed` and `newestTargetReportAt` are null. Whoever may decide always sees them: they are warned, and send back what the page showed.
- **On an account's page** the reports it filed are counted without it, since a count that went up would say who filed it. In the same way its blocks are counted without one on the moderator, whose own page doesn't say how many people blocked them (§6).
- **A deadline doesn't open it.** If time alone did, waiting would be enough. An intimate-image report about a moderator pages when it is filed, at 36 hours and at 48, raises a ticket at 24 hours and then every week (§9), like any other. Until the verdict the image stays hidden from everyone, but its identical copies stay up (§7), so the 48 hours still count. When the other moderator doesn't react, the owner adds someone else as staff, which takes effect at once ([moderation-runbook.md](../api/docs/moderation-runbook.md)).

**Leaving the event changes neither rule.** A report about an event is about everyone who has organized it since the report was filed, whether they left, were removed or made a viewer, or the event was deleted. It doesn't matter that they became an organizer after the report, or a moderator after they left.

- **Both rules read it from one place** (`findSubjects`): the event's organizers now, and `ReportFormerOrganizer` for those who were. Filing a report about an event and an organizer leaving it take turns (`lockOrganizers`), so nobody slips between the two.
- **Only the database writes the table**, at the moment someone stops organizing the event (§1). A report that replaces another copies its rows, since it is about the same people. No API answer or log line carries it: another moderator never learns from it who organized the event.
- **It starts with the migration.** Reports filed before it are covered from then on, for everyone who still organized the event. Who had left before it was never recorded, so it is not guessed.
- **An event without a report about it** leaves nothing to remember: a moderator who left it decides on it like any other.

### The audit log

Log lines are deleted after 30 days, and nobody can page through them. `AdminAuditEntry` is the permanent record: who did what, to which report, event or account, and when. The log lines (§9) stay as they are next to it, because the alerts read those.

**What gets an entry:** opening a report, looking at its evidence, a verdict, setting or releasing a hold, recording a report to the authorities, and every action on an event or an account in the table above. Listing the queue and looking up accounts, events and their members aren't actions: they stay log lines (`report.listed`, and those named in §9 for lookups), which are deleted after 30 days. A request that was refused, or that found nothing to change, has no entry.

- **An action and its entry are saved together.** A change writes its entry in its own transaction (`recordAdminAction`), so there is never one without the other.
- **What can't be recorded isn't shown.** Opening a report and its evidence wait for the entry. If it can't be saved, the request fails and the image is closed unread.
- **An entry holds ids and facts:** the moderator, the action's code, the report, its event, and what belongs to the action (a hold's date and reason, how many reports a verdict closed, whether an authority's number was replaced). Never a name, a title, a note, an authority reference or an object's key.
- **It names an account only when the action was on that account**, such as a member removed by a verdict or an account suspended. When a deleted person's new account is unsuspended through the old account's id, the entry names the new account only: naming both would tie them to one person for good. Who filed a report and whom it is about are not in it; they stay on the report, for as long as the report is kept (§7).
- **Entries outlive what they name.** They have no foreign keys, so deleting an account, an event or a report changes no entry, and no entry holds up a delete. The id of a deleted account stays, and leads to nobody once its tombstone and the evidence about it are gone ([account-deletion.md §6a](./account-deletion.md#what-outlives-the-account)).
- **Nobody edits or deletes one.** No route does, and a trigger refuses every `UPDATE`, `DELETE` and `TRUNCATE` on the table. That stops bugs and slips, not someone with the database owner's password, who could drop the trigger.

**Reading it:** `GET /admin/audit-log`, newest first, in pages. It filters by who did it, by action and by date.

- **Names and titles are looked up when it is read.** They are null once the account is deleted or being deleted, or the event is gone. A deleted event keeps the title on the entry's report, while that is kept.
- **A moderator doesn't see what others did in their own case**, but sees the rest. Left out is what others did to:
  - **a report about them.** A hold, its reason or a police report on it would tell them what `GET /admin/reports` keeps from them;
  - **an OPEN report they filed**, whatever it is about. Other people's reports on the same photo or person stay;
  - **an event that is their own case**, or a report about that event: by the same rule that keeps them from deciding on it (`findOwnEventIds`). What was done about somebody else in the event stays;
  - **an account they have an OPEN report about**, or their own (`findOwnAccountIds`).
- **Nothing says that something is left out.** The query does it, so there is no count, no short page and no difference with a filter on. What they did themselves always stays.
- **What counts is whose case it is now.** Once their report is closed, or the one about them is dismissed, the event's entries show again. A deleted event is nobody's case any more, and once a report itself is purged (§7) nothing says whom it was about: those entries show, with an id alone.
- **Reading it is a log line** (`admin.audit_log.listed`), not an entry.

**The target: act within 24 hours of a report reaching the platform**, and within 48 hours of an intimate-image request. Apple's reviewers expect the 24 hours, and the TAKE IT DOWN Act requires the 48. The overdue alert (§9) is the safety net.

---

## 9. Escalation and alerts

Alerting keys off stable event names in the logs. **The alerts only work once they reach a person**: the log platform and its routing to email and paging are in [alerting.md](../api/docs/alerting.md).

A new report is saved together with what it tips over (the hide threshold, the event's review) and the organizers' pushes about it, and a verdict together with its pushes: one transaction, so a failure saves nothing and the app's retry does all of it again. Reports on the same target take turns on a lock, so each counts every one before it. Every new report also takes turns, per event, with the verdicts, removals, deletes, suspensions, gallery closes and removals of identical copies that settle reports (`lockEventReports`), so two at once never end in a deadlock. An account deletion takes that turn too, for the events of every OPEN report that names the account.

**One lock order.** Every change that needs more than one of these locks takes them in the same order: the event's organizers (`lockOrganizers`), then its reports (`lockEventReports`), then rows (the event, its members and photos, reports). A new report takes the first only when it is about the event (§8), and always the second; between that and its first row come the reporter's own lock for the daily limit (§2) and the target's. An account comes before its membership, and a report before its evidence. An account deletion locks the events whose rows or bans it writes before the account. A join and a removal of the same person take turns on one more, after the event's row (`lockMembership`): the later one always sees the ban or the membership the other saved. A change to several events takes the first two for each event, in order of event id (`lockEvents`). The hourly check writes reports of many events at once, so it takes no turn: it skips a report another request is settling right now (`writeFreeReports`), and one that is still OPEN comes round with the next run.

| Event                                      | Level   | When                                                                                                                              | Fields                                                                                                                                                                                                                      |
| ------------------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `report.created`                           | `info`  | every new report                                                                                                                  | `reportId`, `eventId`, `callerId`, `targetType`, `photoId`, `reportedUserId`, `reason`, `queue`, `replacedReportId` and `replacedReason` when it replaced one (§2), `audit`                                                                                                                    |
| `report.escalated`                         | `warn`  | a report that needs the platform, at filing or when it moves (§3), and each removed identical copy of a child-safety image (§7)   | `reportId`, `eventId`, `reason`, `queue`, `escalationReasons`, `severity` (`page` for `child_safety` and `intimate_image`, otherwise `ticket`), and at filing `nobodyFree` (§8). No identities: they stay on `report.created` and `report.moved_to_platform` |
| `report.moved_to_platform`                 | `info`  | a report moved to the platform's queue after filing (§3)                                                                          | `reportId`, `eventId`, `targetType`, `photoId`, `reportedUserId`, `reason`, `escalationReasons`, who caused it (`callerId` or `userId`), `audit`                                                                            |
| `report.removal_due_soon`                  | `warn`  | hourly, once, when an OPEN intimate-image report is 36 hours old                                                                  | `reportId`, `eventId`, `reason`, `queue`, `removalDueAt`, `hoursLeft`, `nobodyFree` (§8), `severity: page`                                                                                                                                     |
| `report.removal_overdue`                   | `warn`  | hourly, once, when it is past its 48-hour `removalDueAt`                                                                          | the same, with `hoursOverdue`                                                                                                                                                                                               |
| `report.resolved`                          | `info`  | a verdict                                                                                                                         | `reportId`, `eventId`, `callerId`, `targetType`, `photoId`, `reportedUserId`, `action`, `closedReason`, `closedByRole`, `closedReports`, `removedPhotoId`, `removedMemberId`, `authorityReported` (`UPHOLD` only), `audit` |
| `report.stale`                             | `warn`  | hourly, once per report that has been in `PLATFORM` over 24 hours, then weekly while it stays OPEN past 7 days (`reminder: true`) | `stale` (the count), `reportIds` and `eventIds` of the 20 oldest, `oldestEscalatedAt`, `ageDays` of the oldest since filing, `severity: ticket`, `audit`                                                                    |
| `report.evidence.copy_failed`              | `error` | a quarantine copy failed and the original was kept, or was given up because the original is gone, or deleting an intimate image's copy failed after its verdict (§7)            | `reportId`, `err`; `eventId` and `reportIds` instead of `reportId` when the whole discard after an event's delete fails (§8)                                                                                  |
| `report.evidence.hash_lost`                | `warn`  | a removed intimate image was gone from storage before it was ever hashed, so its identical copies can't be found (§7)             | `reportId`, `audit`                                                                                                                                                                                           |
| `report.identical_copies.check_failed`     | `error` | a cover or profile picture with the hash of a removed image could not be read, so it stays until the daily job tries again (§7)   | `reportId`, `eventId` or `userId`, `err` |
| `report.identical_copies.hash_corrected`   | `info`  | a cover or profile picture had the saved hash of an earlier image: its own was saved, and it stays (§7)                           | `reportId`, `eventId` or `userId` |
| `report.identical_copies.found_late`       | `warn`  | the daily job found copies of removed images still up, because the removal that should have taken them failed (§7)                | `images`, up to 20 `reportIds`, `audit`                                                                                                                                                                       |
| `report.listed`                            | `info`  | a moderator listed reports (§8); not logged when the page shows none                                                              | `moderatorId`, `reportIds` (those shown with their details), `audit`                                                                                                                                                        |
| `admin.audit_log.listed`                   | `info`  | a moderator read the audit log (§8)                                                                                               | `moderatorId`, the filters (`actorId`, `actions`), `entries` (how many were shown), `audit`                                                                                                                                 |
| `report.viewed`                            | `info`  | a moderator opened a report (§8)                                                                                                  | `reportId`, `eventId`, `moderatorId`, `audit`                                                                                                                                                                    |
| `user.listed`                              | `info`  | a moderator looked up accounts (§8), also when nobody was found                                                                   | `moderatorId`, `userIds` (those shown), `searchedBy` (`username`, `id`, or absent without a search), `status` (the filter), `audit`. Never the search text |
| `user.viewed`                              | `info`  | a moderator opened an account (§8)                                                                                                | `userId`, `moderatorId`, `audit`                                                                                                                                                                                            |
| `user.events.listed`                       | `info`  | a moderator listed a page of an account's events (§8)                                                                             | `userId`, `moderatorId`, `eventIds` (those shown), `audit`                                                                                                                                                                  |
| `event.listed`                             | `info`  | a moderator looked up events (§8), also when none was found                                                                       | `moderatorId`, `eventIds` (those shown), `searchedBy` (`title`, `id`, or absent without a search), `status` and `galleryState` (the filters), `audit`. Never the search text |
| `event.viewed`                             | `info`  | a moderator opened an event (§8)                                                                                                  | `eventId`, `moderatorId`, `audit`                                                                                                                                                                                           |
| `event.members.listed`                     | `info`  | a moderator listed a page of an event's members (§8)                                                                              | `eventId`, `moderatorId`, `userIds` (those shown), `audit`                                                                                                                                                                  |
| `report.evidence.viewed`                   | `warn`  | a moderator opened reported content (§8)                                                                                          | `reportId`, `eventId`, `moderatorId`, `reason`, `status`, `quarantined`, `severity` (`page` for `CHILD_SAFETY`), `audit`                                                                                         |
| `report.hold.lapsed`                       | `warn`  | daily, for holds that ran out in the past day (§7)                                                                                | `lapsed`, up to 20 `reportIds`, `holdReasons`, `severity: ticket`, `audit`                                                                                                                                                  |
| `user.block.created`, `user.block.removed` | `info`  | the block list changed                                                                                                            | `callerId`, `blockedUserId`, `audit`                                                                                                                                                                                        |

**`report.escalated`, `report.stale`, `report.removal_due_soon`, `report.removal_overdue`, `report.evidence.viewed` and `report.hold.lapsed` are the alerts** ([alerting.md §3](../api/docs/alerting.md#3-events-to-alert-on)); the rest are audit records. Alert lines name the report, never the reporter or the person reported, since alerts are copied out of the log platform.

- **Paging.** A `report.escalated` line with `child_safety` or `intimate_image` carries `severity: page` and pages; every other reason raises a ticket. Both removal-deadline alerts page. The routing lives in the log platform ([alerting.md](../api/docs/alerting.md)); the grading is in code (`escalationSeverity`).
- **The stale check.** It runs on the platform queue, and each report is announced once at 24 hours (`overdueAlertedAt`), so it does not repeat every hour. With several API instances, it runs on one at a time: the run takes a Postgres advisory lock (`runExclusively`), and an instance that finds it held checks nothing and reports `ranElsewhere: true`. One that starts after another has finished does run, and finds those reports already marked as announced. A report still OPEN 7 days after filing is announced again every 7 days, with `reminder: true` and the oldest one's `ageDays`, so a missed alert is not the last word. `StaleReportCheckScheduler` runs every hour with the usual `report.stale_check.run_completed` / `run_failed` heartbeat; its counts are `stale`, `movedToPlatform`, `removalDueSoon`, `removalOverdue` and `reminded`.
- **The removal deadline.** The same hourly run checks `removalDueAt` on OPEN reports (§7). The daily evidence job reports `openOlderThanDays`, the OPEN reports filed more than 7 days ago.
- **Moving reports.** The same hourly run moves `ORGANIZERS` reports past 24 hours to the platform (`organizer_timeout`, §3).

`escalationReasons` holds one or more of:

| Reason                     | Meaning                                                                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `severe_reason`            | The reason is `NUDITY_OR_SEXUAL` or `VIOLENCE`. A photo report of this kind also hides the photo (§5). The report stays with organizers. |
| `child_safety`             | The reason is `CHILD_SAFETY` (§7). Pages.                                                                                                |
| `intimate_image`           | The reason is `NON_CONSENSUAL_INTIMATE_IMAGE` (§7). Pages; the 48-hour clock runs.                                                       |
| `target_is_organizer`      | The reported member, or the uploader of the reported photo, organizes the event and cannot judge it themselves.                          |
| `target_is_sole_organizer` | Added to `target_is_organizer` when no other organizer can act: there is none, or they are suspended or deleting their accounts.         |
| `target_is_event`          | Every report about the event itself (§4).                                                                                                |
| `hide_threshold_reached`   | This report is the one that hid the photo from the event.                                                                                |
| `event_under_review`       | This report put the event under review (§4): joins and new photos are refused until the platform lifts it. Urgent.                       |
| `organizer_timeout`        | Organizers left it OPEN for 24 hours.                                                                                                    |
| `gallery_closed`           | The gallery closed with the report OPEN, or it was filed after close.                                                                    |
| `severe_dismissed`         | An organizer dismissed a severe report, or its reporter was removed from the event (§6).                                                 |
| `target_deleted`           | The photo or account was deleted without a verdict, and the report is severe or already with the platform.                               |
| `target_is_moderator`      | It is about a moderator and stayed open when something else was decided: it needs its own verdict (§3).                                  |
| `automated_flag`           | Planned. Upload screening flagged the photo (§11).                                                                                       |

A repeat that returns an existing report logs nothing, so each report is announced once. Only ids and enum values are logged. The `note` is free text written by a user and is never logged.

---

## 10. Terms acceptance

Guideline 1.2 and Google Play also want users to agree to terms that forbid objectionable content, before they can see or post any. `POST /users/me/onboarding` **requires** `acceptedTerms: true`: onboarding without it, or with any other value, is a 400 and creates nothing. The acceptance time is stored as `User.termsAcceptedAt` (built). No response carries it: the app has no use for it.

The app's onboarding screen shows an explicit consent control that links to the Terms of Use and Privacy Policy, and Continue stays disabled until it is ticked. Both legal screens are reachable before onboarding.

- **The terms say there is no tolerance for objectionable content or abusive users**, and list what is forbidden, child sexual exploitation included. Apple's rejection notices quote this wording.
- **No invite link opens a gallery before onboarding**, so nobody sees a photo before accepting.
- **The minimum age is 16, everywhere** (owner's decision, 2026-12-23). The terms and the privacy policy say so. It is above the ages where COPPA (13) and Quebec's Law 25 (14) ask for a parent's consent. The app doesn't ask for an age: accepting the terms covers it. The store age ratings and the US state app-store age laws have to match it.
- `termsAcceptedAt` stays nullable in the database. Accounts onboarded before the field was required have null, and nothing has been released yet, so no re-prompt is needed. Once the terms change after launch, a versioned acceptance (which version, when) is the way to ask again.

---

## 11. Upload screening

**Planned** (filed once this design is agreed). Apple's guideline 1.2 asks for "a method for filtering objectionable material from being posted". Reports and hiding act only after a photo is up; screening catches the worst of it before anyone sees it.

- **When.** Upload confirmation calls Amazon Rekognition `DetectModerationLabels` on the object already in S3. The photo becomes `READY` as today.
- **Flagged photos.** A photo with a label above the configured confidence in the nudity, violence or exploitation categories gets an automated report:
  - `source: AUTOMATED`, no reporter, a reason mapped from the label;
  - in `PLATFORM` (`automated_flag`);
  - hidden from everyone but organizers until it is judged (§5, rule 3).

  The uploader isn't told.

- **Failure is open.** If the call fails, the photo is published, a warning is logged, and nothing retries. Uploads never wait on the screen.
- **Disclosure.** The privacy policy names image screening by a service provider, as Apple guideline 5.1.2(i) asks.
- **Not in scope.** Matching against known child sexual abuse material (PhotoDNA, Thorn Safer) is for later. It needs an application and a contract, and the law doesn't require it at our size.

---

## 12. Rate limiting

The seven mutations carry `@RateLimit("sensitive")`: 10 a minute per user, on top of the global default.

- `POST /photos/:photoId/reports`
- `POST /events/:eventId/participants/:targetUserId/reports`
- `POST /events/:eventId/reports`
- `PATCH /reports/:reportId`
- `PUT /users/me/blocks/:userId`
- `DELETE /users/me/blocks/:userId`
- `DELETE /events/:eventId/bans/:userId`

The three report endpoints also have a daily limit per member and event, `REPORT_DAILY_LIMIT` (§2).

The two list endpoints stay on the global default. The platform's endpoints (§8) are admin-only and not rate limited per user, except `GET /admin/reports/:reportId/evidence`, which is on `sensitive` so a moderator's account can't be used to page through evidence. See [rate-limiting.md](./rate-limiting.md).

---

## 13. Out of scope

- **Telling reporters the outcome.** A report's response is its receipt (`ReportReceiptResponseDto`, §2): what they gave and `status`, never the `queue`, which would tell them an organizer dismissed or sat on it. Reporters see a dismissed photo come back, and are told nothing else, so organizers can't be pressured through them. The EU DSA would require a decision notice; it comes with an EU launch.
- **Notifications** ([EV-33](https://linear.app/mehrshadfb/issue/EV-33)). Organizers hear about new reports and hidden photos, grouped so that a burst does not flood them, and uploaders when their photo is removed or they are removed from an event. Built, and described in [notifications.md](./notifications.md#report-pushes-are-grouped).
- **Appeals.** A removed photo or member has no appeal flow. When one comes, it goes to the platform, never back to the organizer who decided.
- **Automatic removal.** No number of reports deletes a photo or removes a member. Hiding is the strongest automatic effect, and deleting is always someone's verdict.
- **Hiding members.** A block filters photos. The blocked member still appears in the participants list, flagged for the blocker.
- **A separate decision table.** One verdict writes the same outcome on every report it closes, and the audit log (§8) says who gave it. A table of decisions, with appeals and overrulings linked to it, is for when appeals exist.
- **EU and UK duties.** These are DSA statements of reasons, its notice-and-action rules, and the UK Online Safety Act's risk assessment and records. They come with those markets.
