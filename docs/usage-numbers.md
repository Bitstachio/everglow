# Usage numbers

Numbers the API keeps for the admin dashboard's charts, because they are gone otherwise: closing a gallery deletes its photo rows, and nothing else says what the app looked like on a past day. They are counts only. No table here holds an account id, a title or anything a person wrote, and nothing follows what one account does.

The dashboard reads them through `/admin/metrics` ([below](#reading-them-adminmetrics)).

## When a gallery closes: `GallerySummary`

One row per event, written when its gallery closes, or when the event is deleted before that.

| Column                             | What it holds                                                                                                                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eventId`                          | The event, or null once it is deleted. The numbers stay.                                                                                                                              |
| `planId`                           | The plan version the event was on ([event-quotas.md](./event-quotas.md#how-its-built)).                                                                                               |
| `openedAt`, `closedAt`             | When the gallery opened and closed. `closedAt` is the gallery's close time, not the moment the job got to it. `openedAt` is null when the event ended before its gallery ever opened. |
| `deactivated`                      | Whether an organizer ended it early.                                                                                                                                                  |
| `memberLimit`, `storageLimitBytes` | The limits it had then, bonus storage included. Null means no limit.                                                                                                                  |
| `members`, `organizers`            | Everyone in the event, and how many of them were organizers.                                                                                                                          |
| `contributors`                     | How many different people its photos are from.                                                                                                                                        |
| `photos`, `bytes`                  | Its READY photos and the bytes of their originals. Unfinished uploads don't count.                                                                                                    |

`GalleryPhotoDay` goes with it: how many of those photos were added on each day, a day as [below](#every-night-dailytotals). The nightly totals need it, because a gallery's last photos are usually removed before the night they would be counted.

**No photo goes without it.** The close job writes the row in the transaction that marks the gallery closed (`galleryClosedAt`), and removes photos only after that commits. If the row can't be written, the gallery isn't closed either, and the next hourly run tries again ([photos-architecture.md §12](./photos-architecture.md#12-gallery-close)).

**Every way a gallery ends is covered** by one function, `saveGallerySummary` (`api/src/photos/gallery-summary.ts`). The first call for an event writes the row; later ones change nothing.

**A gallery that opens again is counted once, when it really closes.** Restoring a suspended event can give a closed gallery its days back ([event-quotas.md](./event-quotas.md)). In the same transaction its row and its `GalleryPhotoDay` rows go, and `galleriesClosed` of the day it had closed on goes down by one, if that night was counted already. The next close writes the row anew. `closedEvents` of the nights in between stays as it was measured.

| How it ends                                                                | Where the row is written                                                                 |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| On schedule, or deactivated                                                | `GalleryCloseService`, the only code that sets `galleryClosedAt`                         |
| Deactivated, or past its close time, and deleted before the hourly job ran | `EventsService.delete`                                                                   |
| Deleted by the platform, open or not                                       | `PlatformEnforcementService.deleteEvent`                                                 |
| Deleted with the account of its last member                                | `AccountDeletionPrepService`; previewing that deletion is rolled back, so it leaves none |
| Left without members for moderation, then deleted by the evidence job      | `MemberlessEventPurgeService`                                                            |

A new way to delete an event has to call it too, in the same transaction and before the delete.

**What it misses**

- **Galleries closed before the table existed have no row**, and never get one: their photos were already gone.
- Photos deleted while the gallery was open are not in `photos`, `bytes` or `contributors`, and people who left are not in `members`.
- A photo kept after its uploader deleted their account counts as a photo, but toward no contributor.
- `deactivated` is false for an open gallery that ended because its event was deleted. Its `closedAt` is the moment of the delete.

## Every night: `DailyTotals`

One row per day for the whole app. `DailyTotalsService` writes it at 00:30 in Toronto, half an hour after the day ends.

**A day is a calendar day in Toronto** (`REPORTING_TIME_ZONE`, `api/src/common/utils/reporting-day.ts`), from one midnight to the next. Photos arrive mostly in the evening, and a UTC day would cut a Canadian or American evening in two. The two days a year when the clocks change last 23 and 25 hours and are counted whole. Rows already written keep the zone they were counted in, so don't change it.

**What happened that day** is counted from the rows' own times, and is never null:

| Column                               | Counts                                                                                                                             |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `newAccounts`, `newEvents`           | Accounts and events created.                                                                                                       |
| `joins`                              | People who joined an event. The creator's own place in it doesn't count.                                                           |
| `photosAdded`                        | READY photos, by when their upload was asked for. A gallery that has ended answers from `GalleryPhotoDay`.                         |
| `galleriesOpened`, `galleriesClosed` | Galleries whose opening or closing time was that day. One deactivated or deleted while upcoming never opened, so it is in neither. |
| `reportsFiled`, `reportsClosed`      | Reports made, and reports that left OPEN for any reason: a verdict, or what they were about was deleted. Not one that another replaced ([moderation.md §2](./moderation.md)). |

**How things stood when the job ran** can only be measured at that moment:

| Column                                         | Counts                                                                                                                                                                                        |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accounts`, `suspendedAccounts`                | Accounts, without those being deleted. The suspended ones are in both.                                                                                                                        |
| `upcomingEvents`, `openEvents`, `closedEvents` | Every event, by the `galleryState` its responses carry ([event-quotas.md](./event-quotas.md)).                                                                                                |
| `suspendedEvents`                              | Events the platform suspended. Each is also in one of the three above.                                                                                                                        |
| `photos`, `photoBytes`                         | READY photos and the bytes of their originals. Smaller copies, evidence and unfinished uploads are not in it, and photos kept in a closed gallery for a report, a review or a suspension are. |
| `openReports`                                  | Reports still OPEN.                                                                                                                                                                           |

**Running it again changes nothing.** A day that has a row is never counted again (only a [gallery that opens again](#when-a-gallery-closes-gallerysummary) is taken off it), and two API instances take turns through the job lock ([alerting.md](../api/docs/alerting.md#scheduler-heartbeats)).

**When nights were missed,** the next run fills in what happened on each of them, as far back as 14 days (`DAILY_TOTALS_MAX_DAYS`). How things stood then is gone, so those columns stay null. **Null means "not measured", never zero, and nothing fills it in later.** A chart should show a gap. A day further back than that has no row at all, and neither has any day before the job first ran.

**It is always on,** with no setting, like the other jobs that only use this database. The jobs that are off by default delete files from a bucket that another database may own. This one deletes nothing, and a night it is off can't be made up for.

**What it misses.** It counts what is still there when it runs, so the numbers can be a little low:

- a photo added and deleted by hand before the job ran, or one still uploading at that moment;
- an account, an event or a membership that was made and gone again by then;
- more of the same on a day filled in later, because there was more time to delete. `createdAt` says when the row was written.

Deleting something later never changes a row that is already written.

## Reading them: `/admin/metrics`

Read only, for platform moderators and admins, one route per dashboard screen (`api/src/metrics/`). Every answer is counts: no account ids, no names, and nothing about when anyone last used the app.

| Route                         | Answers                                                                                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /admin/metrics/overview` | What happened per day, and how things stood at the end of the latest measured day.                                                                                                                                             |
| `GET /admin/metrics/growth`   | The accounts made in the range: whether their first event was someone else's or their own, how many have a name, and how many are in an event.                                                                                 |
| `GET /admin/metrics/events`   | The galleries that closed in the range: how many were live (photos from at least 3 people), how many guests they had, when the first guest joined and on which day photos came. Also how big the galleries open right now are. |
| `GET /admin/metrics/plans`    | How many requests each limit refused, how much is stored, how full galleries were when they closed, and the gallery lengths picked for new events.                                                                             |
| `GET /admin/metrics/safety`   | The reports filed in the range by reason and by day and what became of them, how long moderators took, and what is open or past a legal deadline right now.                                                                    |

`GET /admin/metrics/app-health` belongs to them too, but is about now and takes no range: how each scheduled job is doing ([alerting.md](../api/docs/alerting.md), "Job runs in the database"), the pushes of the last 24 hours, and work that is stuck.

**The range** is `from` and `to`, both included, in the days above. It ends yesterday at the latest, because today isn't over, and holds at most 90 days (`METRICS_MAX_DAYS`), enough for twelve weeks. Without either, it is the last 30 days.

**A gap never looks like a zero.** Every day of the range is in `days`, with a `status`:

| `status`            | The day                                                                                                                                                   | Its numbers                                     |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `COUNTED`           | was counted the night after                                                                                                                               | all there                                       |
| `COUNTED_LATE`      | was missed and filled in by a later run                                                                                                                   | what happened is there, how things stood is not |
| `PARTIAL`           | is the first day of `DailyTotals`. Recording began during it, so what came earlier that day is missing. Only for galleries that closed and refused limits | there, and maybe too low                        |
| `MISSING`           | has no row though counting had begun. A run may still fill it in, and yesterday has none until the night's run                                            | null                                            |
| `BEFORE_COLLECTION` | is before the first row there is                                                                                                                          | null                                            |

A total adds up the days that were counted, and `range.daysCounted` says how many those are. `previous`, the same number of days right before, is null unless every day of both periods was counted: 30 days next to 3 would read as growth.

**What is written the moment it happens has no row for a quiet day.** `GallerySummary` and `LimitRefusalDay` can't say by themselves whether nothing happened on a day without rows, or whether it was before they existed. They began in the same release as `DailyTotals`, so the first day of those says which: a later day without rows is a real zero.

**Events are told by the galleries that closed**, not by those created in the range. Only a summary says how many people added photos without reading the photos, and an event that just opened has not had its chance yet. One that was called off before it opened isn't counted. When the first guest joined, and the length of a gallery, come from the event itself, so those leave out events deleted since. The days on which photos came also leave out a gallery that wasn't open for just the days it was given: one an organizer closed early, and one that got days back after a suspension. The hourly job closes up to 100 galleries in a run (`GALLERY_CLOSE_BATCH_SIZE`), so when more close on one night, yesterday's numbers about closed galleries are complete only after its next runs. Photos are kept by Toronto day while a gallery's days are those of its event, so near midnight a photo can count toward the day next to its own.

**Refusals are only the requests the API refused** ([event-quotas.md](event-quotas.md), "Counting refusals"). The app stops people before it sends one where it can: the form for a new event gives way to the limit screen, an invite shows that the event is full, and the room left is checked before an upload. None of them is counted, so more people run into a limit than these numbers say. How many the app stops differs per limit, so the three can't be ranked against each other either.

**Storage has two sources.** What is stored comes from the nightly totals, so a night that wasn't measured has none. How full galleries get comes from the ones that closed in the range, against the limit each had then. The lengths picked for new events are counted from the events, so they also cover days before the first row, and leave out events deleted since.

**What became of reports is read from the reports**, so it has no gaps and changes as they are decided. They are deleted a year after they close (`REPORT_RETENTION_DAYS`), and a range that starts before that is refused: it would look calmer than it was. How often reports were filed at all comes from the nightly totals, which are kept. How long moderators took leaves out reports closed before `closedByRole` existed: nothing says who closed those. It also leaves out the report written for each identical copy of a removed image ([moderation.md §7](./moderation.md)), which closes the instant it is written. Those do count as filed and removed. A replaced report ([moderation.md §2](./moderation.md)) isn't an outcome of its own: only the one that replaced it is counted here, and against the 48 hours.

**A missed legal deadline shows from the moment it is missed.** Intimate-image reports that are open, and those of them past their 48 hours (`removalDueAt`), are counted as they are now, whatever the range. Once closed, a late one counts as late on the day it closed. So does one that closed as `TARGET_GONE`: that is no verdict, but it happens to such a report only a year after it was filed, when nobody ever decided it.

**A moderator isn't told the reason of a report about themselves** ([moderation.md §8](./moderation.md)). The split by reason leaves those reports out and `aboutCaller` says how many they are, so two moderators can see different numbers there. What is open now, and how long moderators took, leave them out as well, since which queue a report is in tells what it is about. Every other number counts them for everyone: `GET /admin/reports` already shows the moderator when such a report was filed and its status, and a missed deadline must show to everyone. A replaced report about them is counted as that list shows it.

**They are cheap enough for every page load.** They read the stored tables, never the photos. The one exception is where new accounts come from, which nothing stores: it is counted from the accounts of the range that still exist, so it also covers days before the first row, and is a little lower than `newAccounts`, which was counted that night. Someone who left their only event, or whose event was deleted, counts as being in none.
