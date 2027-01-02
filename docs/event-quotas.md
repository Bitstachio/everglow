# Free and paid plans

The business model Everglow is going forward with. The **free plan is decided**. The **paid plans are proposed**: they come later, and their prices will be set from real usage.

It replaces the personal 5 GB storage limit with limits per event; [photos-architecture.md](./photos-architecture.md) §9 covers how gallery storage is enforced. Implementation is [EV-64](https://linear.app/mehrshadfb/issue/EV-64), and choosing the gallery length and deactivating events are [EV-103](https://linear.app/mehrshadfb/issue/EV-103); this doc is [EV-67](https://linear.app/mehrshadfb/issue/EV-67).

## Principles

- **The host pays, guests never do.** Joining an event is always free, whatever the plan.
- **Limits follow the event, not the person.** Each event has a plan, and upgrading one event doesn't change the others.
- **Galleries close.** After the window, the photos are removed and the event itself stays (title, members, cover). Members download before that.

## Free (decided)

| Limit                           | Free                                                     |
| ------------------------------- | -------------------------------------------------------- |
| Active events at once           | 2                                                        |
| Members per event               | 30                                                       |
| Gallery storage per event       | 3 GB                                                     |
| How long the gallery stays open | 3 days, 1 week, 2 weeks or 30 days, picked when creating |

- **Active** means the event is upcoming or its gallery is open: an event counts from the moment you create it until its gallery closes or you end it (deactivate it). Only events you created count; events you joined don't. There's no weekly allowance, so a busy weekend is fine as long as no more than 2 are active at once.
- **Gallery storage** is the one limit on what a gallery holds: everything uploaded to the event, by everyone, counts toward its 3 GB. There's no limit on the number of photos. The app shows storage as it is, "1.2 GB of 3 GB", and never turns it into an estimated number of photos.
- Photos upload as they are. Whether to compress some of them before upload is undecided ([EV-94](https://linear.app/mehrshadfb/issue/EV-94)).
- **The gallery length** is picked when the event is created: 3 days, 1 week, 2 weeks or 30 days, 2 weeks by default. The event has a **calendar date** (no time of day) and an **IANA timezone** from the host's device. The gallery opens at the start of that local day, or as soon as the event is created if that day has already started, and stays open for N local days with the open day as day 1 (a 7-day gallery starting 10 April closes at the end of 16 April in that zone). Creating an event a month ahead doesn't lengthen its gallery, and a past date doesn't shorten it: the N days start on the local day it opens. The date can be at most 12 months ahead.
- **An upcoming event** is one whose gallery hasn't opened yet. People can join it and see its details, invites and cover, but nobody can upload (`EVENT_GALLERY_NOT_OPEN`). Its date, timezone and gallery length can still change, and moving the date keeps the timezone, wherever the organizer is at that moment; the gallery then opens on the new local day, or right away if that day has started. When two organizers change these at the same moment, the second change is worked out from the first, so neither writes back the other's old value. Once the gallery opens, those are locked (`EVENT_SCHEDULE_LOCKED`). A longer gallery will be a paid upgrade.
- **When the gallery closes**, uploads stop and the photos are removed, by an hourly job ([photos-architecture.md](./photos-architecture.md) §12). A photo with an open report is kept, hidden, until the report is resolved, and so are all photos of an event that is under review or suspended, until the platform has decided or restored it. The event stays, doesn't count toward the 2 anymore, and nobody in it can reopen it.
- **A suspension stops the clock.** When the platform restores a suspended event, its gallery gets back the days it should have been open, so a suspension that was wrong costs nobody their photos. A gallery that closed meanwhile is open again, with its photos.
  - The time lost runs from the suspension, or from the opening if that came later, until the restore. It is rounded up to whole days on the event's calendar, so the gallery still closes at the end of a day.
  - The date stays as it is for a gallery that lost nothing: one that hasn't opened yet, one that had closed before the suspension, and one an organizer deactivated, before the suspension or during it.
  - The event counts toward the 2 again. If its creator has started others since, they can have 3 open for a while: the restore goes ahead, and they can't create another until they are below the limit.
  - A review doesn't stop the clock. Members can still see and save the photos during one, and it can start from members' reports alone, so it must not be a way to a longer gallery.
- **Deactivating** an event (`POST /events/:eventId/deactivate`) ends it early: for a host who is done, or who needs the place for a new event. Only organizers can do it, upcoming events included. Uploads, joins and invite links stop, and the event stops counting toward the 2 straight away. It can't be undone, and the event records who deactivated it, though no response says so. Deactivating an event that was deactivated before, or has closed, changes nothing.
  - **The photos stay one more day**, so people can save them: the gallery closes at the end of the next day where the event is, or at its own close time if that is sooner. Until then `galleryState` is still `OPEN`, with `deactivatedAt` set. Everyone in the event except the organizer who ended it is told, unless they already heard that it closes then ([notifications.md](./notifications.md#when-the-gallery-pushes-go-out)).
  - **With nothing to save, the gallery closes at once**: a `photoCount` of 0, not open yet, or suspended.
  - Someone who opens an invite is told that the event is closed, and photos whose upload had already started can still be finished.
- **Deleting** an event removes it for everyone. It's possible once its gallery has closed, on schedule or after deactivating it, the way WhatsApp asks you to exit a group before deleting it. An event that was deactivated can also go before that, once no photo is left in it: a `usage.storageBytes` of 0, which counts uploads in progress too. Anything else is refused (`EVENT_STILL_ACTIVE`), so deleting an ended event never takes away the photos it keeps for a day. Moderation has to finish first: an event under review (`EVENT_UNDER_REVIEW`) or with any open report (`EVENT_HAS_OPEN_REPORTS`) can't be deleted ([moderation.md §7](./moderation.md#7-evidence-deletes-and-retention)), and neither can a suspended one, closed or not (`EVENT_SUSPENDED`): it is the platform's to restore or delete ([moderation.md §8](./moderation.md#8-platform-tools)). Deactivating stays allowed, so the event still stops counting toward the 2.
- **A closed event**, whether it closed on schedule or was deactivated, stays in its members' lists, marked closed, with its details and members. Members can remove it from their list (leaving it), and organizers can delete it for everyone. What it no longer allows:
  - **seeing photos**: from the close time on, its photos aren't listed or opened for anyone, organizers included, even before the close job removes them;
  - **joining**: the invite links stop working (`EVENT_GALLERY_CLOSED`), and event responses carry no invite link (`invites` is empty and `invitationUrl` is null);
  - **new invite links**: regenerating one is refused;
  - **a new date or gallery length**: both are locked once the gallery opens. The title, description and cover can still change;
  - **deleting photos on leave**: `?photos=DELETE` is ignored, so photos kept as evidence (open reports) can't be removed by a member.
- **Members** counts every role, organizers included.

### When a limit is reached

The API refuses with a 403 and a `code`, and the error carries nothing else. The app takes the numbers for its copy from two places, which share one shape: a `plan`, its `limits` (null for no limit), and the `usage` counted the same way.

- **An event** carries its own: `limits.members` and `limits.storageBytes`, with `usage` for both (storage in bytes, as a decimal string).
- **`GET /users/me/limits`** has the account's: `limits.activeEvents` and `usage.activeEvents`, plus `nextClosingEvent` (`id`, `title`, `galleryClosesAt`), the active event they are still in whose gallery closes first and frees a place, or null. An event its creator left still counts until it ends, but is never named: they can no longer read it. The app says so on the Leave sheet, and says how many of them count on the limit page. Its `newEvent` lists what the create form offers: the plan a new event gets, its gallery lengths, the default, and the latest date it can have.

| Code                          | When                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------- |
| `ACTIVE_EVENT_LIMIT_REACHED`  | Creating a 3rd event while 2 you created are still open                               |
| `EVENT_MEMBER_LIMIT_REACHED`  | Joining an event that has 30 members, through any role's invite                       |
| `EVENT_STORAGE_LIMIT_REACHED` | An upload batch that would take the gallery past its 3 GB (uploads in progress count) |
| `EVENT_GALLERY_CLOSED`        | Uploading to a gallery whose close time has passed, or to an event that was ended      |
| `EVENT_GALLERY_NOT_OPEN`      | Uploading to an upcoming event, before its gallery opens                              |
| `EVENT_SCHEDULE_LOCKED`       | Changing the date or the gallery length after the gallery has opened                  |
| `EVENT_REQUEST_KEY_USED`      | Creating with a `requestKey` that already made an event (a 409, see below)            |
| `EVENT_STILL_ACTIVE`          | Deleting an event whose gallery hasn't closed, unless it was ended and has no photos  |
| `EVENT_HAS_OPEN_REPORTS`      | Deleting an event while any report about it, its photos or its members is open        |

### Counting refusals

How often people run into the plan's limits is what paid plans will be built on, so every refusal is counted in `LimitRefusalDay`: one row per day, limit, event, plan version and limit value, with a `count`.

| `limit`         | Counts                        | `eventId`                           | `planId`                 | `limitValue`                                       |
| --------------- | ----------------------------- | ----------------------------------- | ------------------------ | -------------------------------------------------- |
| `ACTIVE_EVENTS` | `ACTIVE_EVENT_LIMIT_REACHED`  | null: the limit is about an account | null                     | the active events the account could have           |
| `EVENT_MEMBERS` | `EVENT_MEMBER_LIMIT_REACHED`  | the event that was full             | the event's plan version | its member limit                                   |
| `EVENT_STORAGE` | `EVENT_STORAGE_LIMIT_REACHED` | the event whose gallery had no room | the event's plan version | its storage limit in bytes, bonus storage included |

- **Per event**, so one event refused 50 times (the sum of `count`) reads differently from 50 events refused once (the number of different `eventId`s, not of rows: an event has several on a day its limit changes). For `ACTIVE_EVENTS` only the total is known: nothing says who was refused, on purpose.
- **Under the terms of that moment.** An event can be upgraded, get bonus storage or be deleted later, so the plan version and the limit are saved with the refusal, as the check that refused read them (`PlanLimitException`). They never reach the person who was refused beyond what the error already says. A plan version named here can't be deleted, as with `GallerySummary`.
- **An account's plan isn't named.** Its limits are a constant (`ACCOUNT_PLAN_LIMITS`), not a row of the catalog, and every account is on the same one. A second account plan must add its name here before it is offered; until then every row can still be filled in truthfully.
- **Null means not recorded**, never "no limit", which refuses nobody. Rows from before these two columns were filled in where that was certain. The value is missing for storage refusals of events that had a bonus by then, and both are missing for events already deleted.
- **A refusal is one refused request.** Someone who tries five times counts five times, and an upload the app sends in several batches can count more than once. An invite page or a form that only shows a limit as reached counts nothing.
- **The day** is a calendar day in `REPORTING_TIME_ZONE` (America/Toronto, `src/common/utils/reporting-day.ts`), not in the event's zone, so days can be added up across events.
- **The count never touches the answer.** The refusal rolls its transaction back, so `countRefusal` (`src/plans/limit-refusals.ts`) runs where the error leaves that transaction, after its last retry and once its connection is free. The request doesn't wait for the write, and a stopping API does. A write that fails is logged as `plan.limit_refusal.count_failed` and not tried again, since it may have been saved without an answer.
- **The rows are kept.** There is one per event and day for each limit, or a few when the limit changes that day; they hold no personal data, and the trend over years is the point. `eventId` has no foreign key: the counts stay when the event is deleted.

A new kind of limit needs a `PlanLimit` value and its error code in `LIMIT_BY_CODE` (`src/plans/plan-limit.exception.ts`). Its check throws a `PlanLimitException`, and the transaction that enforces it calls `countRefusal` where its error leaves.

### Sending a create again

A phone that sends `POST /events` and never gets the answer can't tell whether the event was made. So the body takes an optional `requestKey`, a UUID the app makes for that one event and repeats when it tries again:

- **The same key and the same details** answer 201 with the event already created, as it is now. Nothing is created or logged as created again, and the limit of 2 doesn't refuse it, even when that event took the last place. Two such requests at once make one event.
- **The same key with other details** (title, description, date, timezone or gallery length) is refused with `EVENT_REQUEST_KEY_USED` (409). The details are compared with what was first asked for, so renaming the event in between changes nothing.
- **The event was deleted, or its creator left it or was removed:** the same refusal. A late repeat must not bring back an event someone deleted. A new key creates a new event.
- **The event is on hold or suspended:** it is returned, as `GET /events/:eventId` would. A suspended account is refused before any of this, as on every request.
- **A refused create keeps no key**, so it can be sent again once the reason is gone, for example when another event closes.
- **Keys belong to the person who sent them.** Someone else's equal key makes their own event. Without a key, every request creates an event.

The app makes one key for each set of details it sends and keeps them while the form is open, so trying again repeats the key, and changing the details uses another. A key whose answer never came is kept until the app is closed, so typing the same event again in a new form repeats it too. Closing the form after such a try says the event may have been created. Home reloads its list whenever it is shown, so the event is there if it was.

The keys are in the shared `RequestKey` table, under the scope `EVENT_CREATE` ([request-keys.md](./request-keys.md)). The key is taken in the transaction that creates the event, which is what makes two requests one event. The row keeps a SHA-256 of the details, not the details, and goes with the account. A key is deleted after 90 days, long after the app has forgotten it ([request-keys.md](./request-keys.md#how-long-a-key-is-kept)).

### Two requests at once

Concurrent requests can't slip past a limit. Creates by the same person, joins to the same event, and upload batches for the same gallery each take a Postgres advisory lock for their count and insert, so they run one after the other.

### Time zones

An event has one time zone, the one it was created in, and everything about it follows that zone's clock and calendar.

- **Days are the event's days, for everyone.** An event in Vancouver that is open until 7 July says 7 July in Halifax too, where its last minute is already 8 July. The app formats them with `mobile/features/events/lib/event-clock.ts`, never in the phone's zone.
- **The time zone is never named.** It is set once from the creator's phone and kept when the date moves. Under the event's name the app shows the last day only, "Photos kept until Tue, 7 Jul"; the time a photo was added is on the event's clock too.
- **A photo** was added on the day and at the time it was at the event. "Photos from 1 July" in the filter is the same set for everyone. The moment is the upload; the app does not read when or where a photo was taken.
- **How long something takes** ("5h 42m left", "Opens in 4 days") needs no zone and is the same everywhere.

## Paid (proposed, later)

**First: a one-time upgrade for a single event.** It's an in-app purchase by the host, and Apple takes 15% under the Small Business Program.

|                 | Free    | **Plus**              | **Celebration**                                |
| --------------- | ------- | --------------------- | ---------------------------------------------- |
| Price           | $0      | ~$5–10 per event      | ~$30–50 per event                              |
| Gallery storage | 3 GB    | 15 GB                 | 50 GB                                          |
| Members         | 30      | 100                   | Unlimited (fair use)                           |
| Longest gallery | 30 days | 90 days               | 1 year, then an optional yearly "keep forever" |
| Videos          | –       | Up to 1 minute each   | Up to 3 minutes each                           |
| Extras          | –       | Download all as a zip | Everything in Plus, live slideshow, co-hosts   |
| For             | Friends | Bigger parties        | Weddings                                       |

Storage is the limit on every plan, so videos simply take more of it. Each tier is about five times the one below. Each plan offers its own gallery lengths up to its longest, for example 3 days to 90 days on Plus and 1 week to 1 year on Celebration. Create defaults to 2 weeks when that length is offered, otherwise the plan's longest.

**Later: a subscription** (~$4/month or ~$30/year) for people who host often: more active events at once, and every event at Plus level. We add it only once the data shows people buying Plus several times a year.

Why per event first: the whole category charges this way (POV, Kululu, GuestPix, GuestCam charge $5–$99 per event), because most people have a big event only a few times a year and a monthly fee feels wrong to them.

## What the first build includes

1. **Limits stored per event, as its plan**, not as constants in code. A paid tier then means a different plan on the event, and the numbers can change without a release.
2. **A warning before the gallery closes**, at 09:00 where each member is the day before its last day, and 7 days before its last day for galleries open 14 days or more, and once more on the evening of its last day, with "download all" ([notifications.md](./notifications.md#when-the-gallery-pushes-go-out)).
3. **Usage tracking:** storage used, members and downloads per event. These set the paid prices. What each gallery held when it closed is kept ([usage-numbers.md](./usage-numbers.md)); downloads are not counted yet.
4. **Reported photos are kept when a gallery closes**, for the retention window in [EV-61](https://linear.app/mehrshadfb/issue/EV-61), so closing a gallery never destroys evidence.

## How it's built

**Plans are a versioned catalog in the database.** Each event points at the plan version it was created on, so a paid plan, or a change to a plan, is a data change, not a refactor, and never changes events already created or sold.

- **`Plan`** rows hold a plan's terms: `code` (`FREE` today; Plus and Celebration later) and `version`, plus one column per kind of limit: `memberLimit`, `storageLimitBytes`, `galleryWindowDays` (the longest gallery), and `galleryWindowOptions` (the lengths a host can pick, in days; a check constraint keeps `galleryWindowDays` the longest of them). Null means no limit. A new kind of limit (videos allowed, longest video, …) is a new column here, never on `Event`. The free plan's lengths arrived in its version 2; events created before it keep version 1's fixed 30 days.
- **Plan rows never change.** A database trigger refuses updates. To change a plan's terms, insert its next version; new events get the highest version of their plan's code, and existing events keep the version they point at. A version that events use can't be deleted (foreign key, `RESTRICT`).
- **`Event.planId`** points at that version. **`Event.bonusStorageBytes`** is storage given to that one event on top of its plan (an add-on, a support grant), added to the plan's storage limit.
- **`EventPlanService`** runs every check and resolves an event's limits (`limitsOf`: its plan version's terms plus its bonus). Plan rows are cached by id, which is safe because they never change. Nothing else hard-codes 30, 3 GB or 30 days. The free plan's first version is seeded by migration `20261001210000_add_plan_catalog`.
- **Account limits** (2 active events) stay a constant, `ACCOUNT_PLAN_LIMITS`, until a host subscription exists; that can become its own catalog then. `EventPlanService.accountLimitsFor` and `accountUsageFor` answer for the account the way `limitsOf` and `usageFor` do for an event.
- **`Event.date`** is a calendar day (`DATE`). **`Event.timezone`** is the IANA zone for that day's bounds. **`Event.galleryOpensAt`** is the start of that local day, or the moment the event was created (or, while upcoming, last rescheduled) if that day had already started. **`Event.galleryClosesAt`** is the end of the last local day of the window (open day + `galleryWindowDays` − 1). Deactivating moves `galleryClosesAt` to the end of the next day at the latest (to now with nothing to save) and records `deactivatedAt` and `deactivatedById`. **`Event.galleryClosedAt`** is set when the close job (`GalleryCloseService`, hourly, on with `GALLERY_CLOSE_ENABLED=true`) removes the photos. Responses carry `galleryState` (`UPCOMING`, `OPEN` or `CLOSED`), separate from the moderation `status`, the schedule, and `galleryWindowOptions`: the lengths the event's own plan version offers, for changing it while it is upcoming.

Adding Plus later means a new `EventPlan` enum value and a `Plan` row for its first version. An upgrade points the event at that version, and its gallery can then be made longer, up to the new plan's longest. An add-on only increases `bonusStorageBytes`.

## Costs

Photos are stored in S3.

- **Storage is cheap:** a full 3 GB gallery costs about $0.07 a month, and a full 50 GB Celebration about $1.15.
- **Downloads are the real cost:** $0.09/GB after 100 GB free per month. They grow with gallery size times the number of members:

| If every member downloads everything | Gallery | Members | Cost  |
| ------------------------------------ | ------- | ------- | ----- |
| Free                                 | 3 GB    | 30      | ~$8   |
| Plus                                 | 15 GB   | 100     | ~$135 |
| Celebration                          | 50 GB   | 200     | ~$900 |

Most members never download everything, so a realistic event costs much less. The paid plans still need guardrails before they ship:

1. browse with smaller images in the app (thumbnails and display sizes), with originals only on an explicit download;
2. "Download all" hands out each original once per member, not repeatedly;
3. put CloudFront in front of the bucket (1 TB free per month, cheaper per GB after).
