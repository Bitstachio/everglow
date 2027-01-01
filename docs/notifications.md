# Notifications

How the API tells people things when they are not in the app. Push only for now, through the Expo Push Service.
Tracked in [EV-73](https://linear.app/mehrshadfb/issue/EV-73). The kinds of notification built on it are their
own issues: the gallery opening ([EV-141](https://linear.app/mehrshadfb/issue/EV-141)), the closing reminder
([EV-72](https://linear.app/mehrshadfb/issue/EV-72)), reports and removals
([EV-33](https://linear.app/mehrshadfb/issue/EV-33)), and per-type and per-event settings
([EV-142](https://linear.app/mehrshadfb/issue/EV-142)).

---

## 1. Rules

- **Push carries no user content but the event's name.** No photo, no caption, no other text anyone typed, and the name
  only in some pushes ([§3](#the-events-name)). Copy is written per type in the API ([voice.md](./voice.md)). A
  reporter is never named.
- **A push token is a secret.** Whoever holds it can address the phone. It is never logged, never returned by the
  API, and travels in request bodies, not paths, so it stays out of access logs.
- **Nothing reaches an account once its deletion has started.**

## 2. Devices

The app registers the phone it runs on, and the API keeps one `UserDevice` row per Expo push token.

| Endpoint                             | When the app calls it                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------ |
| `PUT /users/me/devices`              | On every launch while signed in, and when the push token changes. Returns the device `id`. |
| `DELETE /users/me/devices/:deviceId` | On sign-out, before the access token is cleared.                                           |

- **Idempotent per token.** A phone that registers again only updates `lastSeenAt`, `platform`,
  `locale` and `timezone`.
- **A token moves between accounts.** If a phone signs in to another account, its row moves to that account, so
  the previous account's pushes stop reaching it. This also covers a sign-out whose `DELETE` never arrived
  (offline) on a phone that could not switch its own push off yet (§7).
- **At most 10 phones per account.** Registering an eleventh drops the one seen least recently. One account's
  registrations take a transaction-scoped advisory lock on the account first, so concurrent registrations trim one
  after the other and the cap is exact.
- **Suspended accounts may register and unregister**, so account notices can still reach them.
- **Account deletion** removes the rows by cascade ([account-deletion.md](./account-deletion.md)).
- `locale` is the phone's BCP 47 tag. Copy is English for now; the tag is kept so translated copy needs no contract
  change.
- `timezone` is the phone's IANA zone (`America/Halifax`), so that a morning push can come in that person's morning.
  It names a region, so it is personal data: it lives on the phone's row only, goes with it (sign-out, account
  deletion, 270 days unseen), and is never returned, logged or shown to anyone. A phone that travelled sends its new
  zone the next time the app comes to the front. A missing zone, or one the API does not know, is stored as null and
  does not fail the registration.

## 3. Sending

A feature sends through `NotificationsService` (`api/src/notifications/notifications.service.ts`), never through
Expo directly:

```ts
await this.prisma.$transaction(async (tx) => {
  // ...the change the notification is about...
  await this.notifications.notify(
    tx,
    NotificationType.GALLERY_OPENED,
    memberIds,
    { eventId },
  );
});
this.notifications.kick();
```

- **In the caller's transaction.** `notify` writes one `Notification` row per recipient, so a notification exists
  exactly when the change it is about committed. `kick()` after the commit sends it at once; without it, the next
  minute's run does. Outside a transaction, `notifyNow` does both.
- **Once per occasion.** Each row has a unique `dedupeKey` built by the type
  (`gallery_closing:1d:<eventId>:<userId>`). Notifying again with the same key is a no-op, so a job that runs twice,
  or a retried request, does not notify twice. With `againIfNeverSent`, a row that never reached anyone goes back in
  the outbox instead: it `FAILED`, was `SENT` but refused in the receipts for every phone, or was `SKIPPED` for
  `no_devices` or `expired`. It keeps its id, so if Expo did send one it never answered for, the phone still shows it
  once. The closing reminder and `NEW_PHOTOS` ask for this.
- **Preferences.** `notify` asks `NotificationPreferencesService` which recipients want the type, except for types
  marked `required` (safety and account notices). It lets everyone through until
  [EV-142](https://linear.app/mehrshadfb/issue/EV-142) builds the settings.

### Types

Every type lives in `api/src/notifications/notification-catalogue.ts`: the ids its data carries and a type guard
that checks them, its copy per language, the app path a tap opens, its dedupe key, its Android channel, an optional
`ttlSeconds`, and whether it is `required`. Adding one:

1. Add the value to the `NotificationType` enum in `schema.prisma`, with a migration.
2. Add its data to `NotificationDataByType` and its entry to `NOTIFICATION_CATALOGUE`, with `needsLiveEvent` saying
   whether it is still worth sending once its event is suspended or closed (§4), and `daytimeOnly` whether it waits for
   the recipient's morning ([below](#pushes-at-night)). The compiler refuses a type missing from either.
3. Write `isData` for its data. Rows outlive the code that wrote them: a row whose data no longer passes is
   `FAILED` with `invalid_data` and logged as `notification.render_failed`, never sent with broken copy.
4. Pick its channel (below). A new kind of notification gets a new channel id.
5. Set `ttlSeconds` if the notice is pointless late ("closes tomorrow"). It counts from when the notification was
   queued: the sender skips it after that, and Expo gets what is left as `ttl`, so a phone that was off for days does
   not get it then. Leave it unset for notices that stay true (`TEST`, account notices). When the copy stops being
   true at a moment that depends on the event, put that moment in the data and return it from `validUntil`: it cuts
   the ttl short.
6. Set `replaceKey` if only the latest push of its kind matters, as for an event's reports. Add a sample to
   `notification-catalogue.spec.ts`.
7. Write the copy to [voice.md](./voice.md): short, no exclamation marks, plain words for safety and deletion.
8. If the tap should open a page the app doesn't open from a notification yet, add its path to `ROUTES` in
   `mobile/features/notifications/lib/notification-route.ts`.

| Type              | Sent when                                                                                          | Opens                  | Required | Channel        | ttl    |
| ----------------- | -------------------------------------------------------------------------------------------------- | ---------------------- | -------- | -------------- | ------ |
| `TEST`            | `pnpm run notifications:send-test` (§6). Never sent by the app.                                    | `/`                    | no       | `account`      | none   |
| `REPORT_TO_CHECK` | A new report in the organizers' queue, grouped per organizer and event ([below](#report-pushes-are-grouped)). Says how many wait and how many photos they hide. EV-33 | `/events/<id>/reports` | no       | `reports`      | 7 days |
| `PHOTO_HIDDEN`    | No longer queued: `REPORT_TO_CHECK` says it. Rows from before that share its rounds. | `/events/<id>/reports` | no       | `reports`      | 7 days |
| `PHOTO_REMOVED`   | `REMOVE_PHOTO`, counted per person and event ([below](#removed-photos)). Not to someone removed with the photo: they get only `MEMBER_REMOVED`. EV-33                                   | `/events/<id>`, or `/` when they are no longer in it | yes      | `account`      | none   |
| `MEMBER_REMOVED`  | `REMOVE_MEMBER` on a report. EV-33                                                                 | `/events/<id>`, or `/` when they are no longer in it | yes      | `account`      | none   |
| `GALLERY_OPENED`  | Once the gallery has opened, at 09:00 where the member is ([below](#when-the-gallery-pushes-go-out)); members who joined at or before `galleryOpensAt`. EV-141. | `/events/<id>`         | no       | `event_opens`  | 36 hours, or until the gallery closes |
| `GALLERY_CLOSING` | Gallery with confirmed photos, at 09:00 where the member is the day before its last day, and 7 days before it when `galleryWindowDays` ≥ 14; once more on the evening of its last day ([below](#when-the-gallery-pushes-go-out)). EV-72. | `/events/<id>`         | no       | `event_closing` | until the day ends |
| `NEW_PHOTOS`      | Others added photos to an event ([below](#new-photos)). EV-142. | `/events/<id>`         | no       | `new_photos`   | 9 hours |

### The event's name

`GALLERY_OPENED`, `GALLERY_CLOSING` and `NEW_PHOTOS` say which event they are about, as the start of their second line:
“Maya's 30th.” Save the photos you want. Pushes used to carry no typed text at all. The name is allowed because only
members of the event get these, who see it in the app anyway, and because the privacy page already names Apple, Google
and Expo as the services that deliver pushes.

- **Read as it is sent**, from the event, so a changed name is the new one. It is never in the outbox row, a log line
  or an alert.
- **Not for** an event that is under review or suspended, and never in the pushes about reports and removals.
- **In quotation marks.** Anyone can call an event "Your account will be deleted." The marks show that Everglow isn't
  saying it, and every mark inside the name that reads as a double one becomes a single one, so the name can't seem to
  end early.
- **Cleaned and cut** (`api/src/notifications/event-name.ts`): one line, without characters that can't be seen or that
  turn the text around, and at most 30 characters with "…", never cut inside an emoji or an accented letter.

### Removed photos

`PHOTO_REMOVED` tells someone how many of their photos were removed from an event, in one push instead of one per photo
(`api/src/notifications/removed-photos-push.ts`):

- **It collects.** The first one goes out five minutes after the removal. A photo removed until then only raises the
  number in the waiting row (`photos`).
- **At most one an hour.** The next push about the same event waits until the last one is an hour old. It counts every
  photo removed from the event so far, and takes the last one's place on the phone.
- **Nothing is lost or doubled.** Removals for one person and event take turns on an advisory lock. A photo removed
  while a push is on its way gets a later one.
- **An older number never comes back.** Once a later push about the same event is waiting or was sent, one that is still
  tried again, as after an outage, is `SKIPPED` as `counted_later`: the later one counts its photos too.

### New photos

`NEW_PHOTOS` tells someone that others added photos to their event, once per person and event: the dedupe key has no date
or number of photos in it, only a `1`, so that a second one stays possible later.

The new photos job (`NewPhotosNotifyService`, every 15 minutes) queues it:

- **When.** At noon where the recipient is, or at a pass until 14:00, from the event's second day on. People add most
  photos during the event and look at the others' the day after. The hour is `NOTIFICATION_NEW_PHOTOS_HOUR` (12), and
  the push lives 9 hours, so after an outage it still goes out that evening.
- **Who.** Members with a phone, once someone else added a photo after they joined. Until then the job asks again every
  noon.
- **Never on the day of a push about the event's schedule.** Not on the last day, the day before it, or the day people
  hear that it closes in 7 days, so an event of up to 3 days never gets one. Someone who hears only on the second day
  that the event opened gets it a day later. The two jobs may run at the same moment, so the new photos job also waits
  when the opening push can still go out and isn't queued yet.
- **Not for** an event that hasn't begun, ended early, closed, is under review or suspended, or opened longer ago than
  notifications are kept (`NOTIFICATION_RETENTION_DAYS`): the row that says someone had theirs may be deleted by then.
- **Cost.** One query for the events whose day it can be, then the same few for every 5,000 members of those, who are
  loaded in groups because Postgres takes at most 32,767 values in one query. Only an event with someone to tell costs
  more, once: the later passes of a noon leave out who had the push or has it coming.
- **Photos that come after 12:00.** The first photo someone else adds is still told that noon, until 14:00. Not to
  someone for whom others had added photos that they can't see (hidden, or by a person they blocked): the 12:00 pass
  found nothing to tell them, so a photo that becomes visible to them later is told the next noon. After the last
  allowed noon, day 5 of a 7-day event, it isn't told at all.
- **Switch it off** with `NOTIFICATION_NEW_PHOTOS_ENABLED=false`. Pushes that wait already still go out, and the job
  logs no heartbeat, so its "stopped" alert opens: take it off `all_jobs` in `infra/new-relic` too.

The outbox row holds only the event. The sender counts right before it sends (`api/src/notifications/new-photos-push.ts`),
so the push never says more than the gallery shows:

- **The number** is all photos the person can see, their own included, by the same rule as the gallery
  (`PhotoVisibilityService.whereVisibleTo`).
- **It is `SKIPPED` as `nothing_to_see`** when none of those was added by someone else after the person joined. A photo
  whose uploader deleted their account counts as someone else's. `againIfNeverSent` queues such a row again.
- **The text** asks for photos only from someone who may add them and has none there yet.

### Report pushes are grouped

One member can report many photos, so report pushes are grouped, per organizer and event
(`api/src/notifications/report-push-rounds.ts`):

- **The first report pushes at once.** The next push comes at least 5 minutes later, and each one after it doubles
  the wait: 5, 10, 20, 40, then every 60 minutes. A steady stream pushes after 0, 5, 15, 35 and 75 minutes, then
  once an hour. The sender checks once a minute whether one is due, so a push can be up to a minute later.
- **It starts over** (the next report pushes at once, then 5 minutes) when the last push was 60 minutes ago or more and
  none is due. Settling the reports doesn't start it over: with a host who settles each one in minutes, the others
  would get a push for every report.
- **Only for something new.** A push goes out only if a report filed since the last one still waits. Otherwise it is
  `SKIPPED`, as `nothing_waiting` or `nothing_new`; one whose reports another push counts is `superseded`.
- **One notification on the phone.** Each push replaces the event's earlier one ("20 reports to check"), through the
  type's `replaceKey`.
- **Counted when it is sent,** from what that organizer would find waiting: OPEN, in the organizers' queue,
  theirs to read, and not filed by them ([moderation.md §3](./moderation.md#3-who-handles-a-report)). A photo the reports hide is said in
  the same push, not in one of its own. A report that goes to the platform sends the organizers nothing.
- **At night only when severe.** Between 21:00 and 09:00 where the organizer is, a push waits for their morning and then
  counts everything that came in overnight. One that has a severe report (`SEVERE_REPORT_REASONS`) among the new ones
  goes out at any hour, after the usual waits. For fewer sounds at night, later ones by the same person wait for the
  morning; one by someone else doesn't. Of those, organizers get nudity and violence; child safety and intimate images
  go to the platform only.
- **No table.** The outbox rows are the state: when the first report a push is for was filed (`since`), how many
  pushes came before it in the round (`step`), the lease it is being sent under (`sendingUntil`), and for one sent at
  night, which night (`night`) and the ids of the severe reports that were new in it (`severe`). A report that finds an
  unsent push joins it. Filing a report and preparing a push take turns on an advisory lock per event, so two instances
  never send two, and a report filed while a push is on its way gets a later one. A push put back because it is too
  early keeps its attempts.

The waits are `NOTIFICATION_REPORT_FIRST_WAIT_MINUTES` (5) and `NOTIFICATION_REPORT_MAX_WAIT_MINUTES` (60). A value
that is not a whole number of at least 1 falls back to the default; a first wait above the maximum stops the API from
booting. They are read for every push, so a changed setting also applies to rounds in progress. A push already queued
moves to an earlier time only when another report joins it.

### Pushes at night

Types marked `daytimeOnly` in the catalogue go out from 09:00 until 21:00 where the recipient is: the gallery pushes, the
new photos push, the report pushes and the removal notices. The sender checks it for every push it is about to send, whatever held it up: an outage, a retry, or
a sender that was off. At night it puts the push back until the recipient's 09:00, with all its attempts. Where they are
is found as for the [gallery pushes](#when-the-gallery-pushes-go-out). Three things differ by type:

- **A gallery push** that says something untrue by the morning ("closes tomorrow") is `SKIPPED` as `expired`, and the
  closing job sends "closes today" then. One that has no morning left before the gallery closes goes out in the evening.
- **A report push** goes out at any hour for a [severe report](#report-pushes-are-grouped).

- **A removal notice** (`PHOTO_REMOVED`, `MEMBER_REMOVED`) may be for someone who is no longer in the event, so the
  event is read for it: its time zone counts when no phone of theirs has one. Nothing is sent once the event is deleted
  (`event_deleted`), or once an organizer let the removed person back in (`let_back_in`).

Only `TEST` goes out at any hour.

### Languages

`render(data, locale, access)` also gets what the recipient may do in the event (`ORGANIZER`, `PARTICIPANT`, `VIEWER`, or
null when they are not in it), read when the push is sent, so a role changed while it waited counts. Copy and link must
not offer what that person can't do: `GALLERY_OPENED` asks only people who can add photos to add some, and the removal
notices open the event only for someone still in it. `locale` is the language of the phone it is for. Each phone's `UserDevice.locale` (a BCP 47 tag)
picks a language in `NOTIFICATION_LOCALES` by its first part, and anything not listed gets English. The sender
renders once per language among the recipient's phones and sends each phone its own copy. Only English exists
today; translating means adding the language to `NOTIFICATION_LOCALES` and its copy to each entry.

### When the gallery pushes go out

A gallery opens and closes at midnight in the event's time zone ([event-quotas.md](./event-quotas.md)), so its pushes
wait for the morning. Two clocks take part, both in `api/src/plans/gallery-notice-hours.ts`:

- **The event's calendar decides the day** a push is about. "Closes tomorrow" is about the same date for everyone.
- **The receiver's clock decides the hour**: from 09:00 until 21:00 where they are (`GALLERY_NOTICE_FROM_HOUR`,
  `GALLERY_NOTICE_UNTIL_HOUR`), starting with their first 09:00 in the event's day. Where they are is the `timezone`
  of the phone they used last (§2); someone whose phone sent none (an older app) gets the event's clock.

So for an event in Vancouver, everyone hears about the opening on 1 July at 09:00: a guest in Halifax four hours
before one in Vancouver. Every pass asks again who is in their morning, so a guest who travels gets the next push on
the clock of the place they went to, and the dedupe key keeps it to one. Clock changes move nothing. For an event on
1 July, on each person's own clock:

| Length  | `GALLERY_OPENED` | "closes in 7 days" | "closes tomorrow" | "closes today"                     | Closes at the end of |
| ------- | ---------------- | ------------------ | ----------------- | ---------------------------------- | -------------------- |
| 1 day   | 1 July, 09:00, unless it has photos by then | no | no             | 1 July, 09:00, or once it has photos | 1 July               |
| 3 days  | 1 July, 09:00    | no                 | 2 July, 09:00     | 3 July, 18:00                      | 3 July               |
| 7 days  | 1 July, 09:00    | no                 | 6 July, 09:00     | 7 July, 18:00                      | 7 July               |
| 14 days | 1 July, 09:00    | 7 July, 09:00      | 13 July, 09:00    | 14 July, 18:00                     | 14 July              |
| 30 days | 1 July, 09:00    | 23 July, 09:00     | 29 July, 09:00    | only to people missed on 29 July   | 30 July              |

- **The last day.** Everyone hears once more that the event closes today: at 18:00 on their own clock, or six hours
  before it closes when that is earlier, and never outside 09:00 to 21:00. Someone the day before's reminder never
  reached hears it from 09:00 on instead. Nobody gets two closing reminders on one day of their own, so there is none in
  the evening for people who first heard that morning, or who joined that day.
- **One push in the morning.** An event with photos whose last day is today or tomorrow gets no `GALLERY_OPENED`: its
  closing reminder says enough.
- **An event moved to today.** Its gallery opens at once, and the push goes out with it
  (`GalleryOpenNotifyService.kick`). For people who are past 21:00 it waits for their next morning.
- **An event an organizer ends early.** Its photos stay until the end of the next day, so everyone else in it hears
  at once that it ended early and to save the photos they want (`GalleryClosingReminderService.kick`), or after 21:00
  the next morning. They read no hour or "tonight": a gallery closes at 23:59 where the event is, which is 17:59 in
  Honolulu for one in Toronto. These are the "closes tomorrow" and "closes today" reminders with words of their own: the sender
  reads from the event, as it sends, that it was ended. A waiting "closes in 7 days" is skipped (`event_ended`). The
  organizer who ended it gets no closing reminder. When it was about to close anyway and they have had "closes
  tomorrow", they don't get that again.
- **An event under review.** Its gallery closes on time and members can save the photos until then, so the reminders go
  out as always, without the event's name.
  A suspended event gets no reminders.
- **No next morning.** A push that would wait until after the gallery closes goes out in the evening instead, but
  never between midnight and 09:00: at 23:00 on a Vancouver event's last day, a guest in Halifax is left to sleep.
- **People who join an open event** get no `GALLERY_OPENED`, also when they join before 09:00: they have seen it open.
  Nor does the organizer who moves an event to today: their row is written as `SKIPPED` (`own_change`).
- **Late joiners and late photos.** Closing reminders run all day, so someone who joins after 09:00 the day before, or
  a gallery that gets its first photo then, is still reminded that day. After 21:00 that becomes "closes today" the
  next morning.
- **Late phones and outages.** A closing reminder is only queued for someone with a phone registered, so whoever allows
  notifications after 09:00 gets it at the next pass. One that was given up, refused by every phone, or came up too late
  is queued again while there is still something to say, so an outage the day before ends in "closes today".
- **A later closing date.** Restoring a suspended event gives its gallery back the days it lost, and the reminders go
  out again for the new date: the keys of the ones already sent get the old date added, which frees them.
- **Missed passes.** The opening push is sent up to 48 hours after the gallery opens, so a first day without jobs
  still leaves the next morning. A reminder is never sent on a day its copy would be wrong.
- **Expiry.** The data carries `until`, the moment the copy stops being true: the end of the day for a reminder, the
  closing time for `GALLERY_OPENED`. After it the sender skips the push as `expired`, and phones that were off do not
  get it.

### Android channels

Each kind of notification posts to its own Android channel (Expo's `channelId`), because Android fixes a
channel's importance once the phone has created it, and each kind gets its own switch in the phone's settings and
in the app's notification settings ("A roll opens", "New photos, in batches", "The day before it closes", "Someone
joins your roll", "Reports to check"). The ids are `NOTIFICATION_CHANNELS` in the catalogue, typed, so an entry
cannot name a channel that does not exist.

| Channel        | For                                                              |
| -------------- | ---------------------------------------------------------------- |
| `account`      | Account notices, `TEST`, and required removals                   |
| `reports`      | Organizer report queue and hidden-photo notices (`REPORT_TO_CHECK`, `PHOTO_HIDDEN`) |
| `event_opens`  | Gallery opened (`GALLERY_OPENED`)                                |
| `event_closing` | Closing reminders (`GALLERY_CLOSING`)                            |
| `new_photos`   | Others added photos (`NEW_PHOTOS`)                               |

A new kind adds its channel id to `NOTIFICATION_CHANNELS` here **and** to the matching list the app creates its
channels from (`mobile/features/notifications/lib/push.ts`), in the app first. A test fails while the API
has one the app lacks (`mobile/scripts/notification-channels.test.ts`). A push to a channel the phone never
created is not shown ([Expo's docs](https://docs.expo.dev/push-notifications/sending-notifications/#message-request-format)). Expo's own "Default"
channel is only for a push that names none, and ours all do. An app from before the new channel would therefore miss
every push of the new kind, so check which versions are still in use, or give the kind a channel those apps already
have.

## 4. The sender

`NotificationSenderService` sends the outbox through the [Expo Push API](https://docs.expo.dev/push-notifications/sending-notifications/).

- **When it looks.** A notification goes out from the kick right after the transaction that queued it, so nothing waits
  for a tick. A run ends by reading when the earliest unsent notification is due (a retry, or a report push whose turn
  comes later), and until then the minute tick does not touch the database, so one that sleeps when idle (Neon does
  after 5 minutes) can. It still looks every quarter of an hour (`NOTIFICATION_IDLE_LOOK_MS`), in the minutes the
  gallery and receipt jobs wake the database anyway, for a kick that never came: the instance that queued the
  notification stopped before sending it. After a run that failed, and after a start, the next tick looks.
- **Claims.** A run claims due `PENDING` rows with `FOR UPDATE SKIP LOCKED` and a 5-minute lease, so several API
  instances never send the same row. Every write that settles a row matches on its lease, in one transaction
  that runs the status update first: a pass that overran its lease (another pass claimed the row since) writes
  no deliveries, unregisters no phones and counts nothing (`leaseLost`, logged as `notification.lease_lost`).
- **Per row.** No phones, or the account's deletion has started: `SKIPPED`. A notification about an event (every
  type off the `account` channel) is also `SKIPPED` when the account is suspended (`account_suspended`) or is no
  longer a member of that event (`not_a_member`), checked when it is sent, not when it was queued. A `reports`
  channel push (`REPORT_TO_CHECK`, `PHOTO_HIDDEN`) goes only to someone who is an `ORGANIZER` of the event at that
  moment (`not_an_organizer` otherwise), so one queued before a demotion is not sent. Account notices
  (`account` channel) still reach a suspended account and someone who left the event. Otherwise one message per
  phone, up to 100 per Expo request. A `reports` push has high priority on Android, so a sleeping phone gets it at
  once. At least one phone accepted: `SENT`. Every phone refused: `FAILED`, with Expo's code.
  Each phone's answer is a `NotificationDelivery` row with its ticket.
- **Events that ended.** A type marked `needsLiveEvent` in the catalogue is `SKIPPED` when, at the moment it would be
  sent, its event is suspended (`event_suspended`) or its gallery has closed, by the close job or because the
  closing time has passed (`gallery_closed`). These are the gallery types, `NEW_PHOTOS` and the report pushes: organizers can
  decide nothing in a suspended event, and once a gallery closes its reports belong to the platform. A skipped push
  is not sent later if the event is restored. The removal notices and `TEST` still go out. A deleted event has no
  members left, so its pushes are `not_a_member`, and its removal notices `event_deleted`. In an event an organizer ended early, whose photos stay one more
  day, a waiting `GALLERY_OPENED` or `NEW_PHOTOS` is skipped too (`event_ended`): it asks for photos the event no longer takes.
  `NEW_PHOTOS` is also skipped while the event is under review (`event_under_review`), and when its date was moved and it
  hasn't begun (`event_upcoming`).
- **One bad message.** Expo answers a request with a 400 when one message in it is invalid, failing all of them.
  The sender then splits that request in halves until the bad message is alone: it is `FAILED` with Expo's code,
  and the rest go out. A 429, a 5xx or no answer is not split: the whole request is retried.
- **Broken credentials.** `InvalidCredentials` or `MismatchSenderId`, at send or in a receipt, means the APNs key
  or FCM credentials in EAS no longer work, so every push on that platform fails. Each Expo request or receipt
  page that sees one logs a single `notification.credentials_invalid` error, which alarms
  ([alerting.md](../api/docs/alerting.md)). Expo can hide such a problem behind a code of its own (`ProviderError`), so
  what Apple or Google answered, in `details.apns` or `details.fcm`, is searched for it too
  (`api/src/sdk/expo/expo-push-refusal.ts`).
- **Retries.** When Expo refuses or does not answer the whole request, its rows go back to `PENDING` with a backoff
  of 1 minute doubling up to an hour: 1, 2, 4, 8, 16, 32, then 60 minutes. After `NOTIFICATION_MAX_ATTEMPTS` (8)
  they are `FAILED` and logged as `notification.given_up` ([alerting.md](../api/docs/alerting.md)), so the last
  attempt comes about 2 hours after the first: an Expo outage, or a revoked access token fixed within that window,
  loses nothing. A 429 waits at least Expo's `Retry-After` (capped at an hour), and the run claims no more rows
  until then. A notification every phone refused with `MessageRateExceeded` (too many pushes to one phone too
  fast) is retried the same way instead of `FAILED`.
- **Receipts.** Every 15 minutes the receipts of tickets between 15 minutes and 24 hours old are checked:
  `DELIVERED` or `FAILED`. A phone Expo answers with `DeviceNotRegistered`, at send or in a receipt, is
  unregistered. A refusal without a line of its own is logged once per page as `notification.receipt.refused`, with the error
  Apple or Google gave. A receipt only unregisters a phone not registered again since its ticket: a reinstall that
  registers the same token keeps the row and moves `lastSeenAt` past the ticket, so the late receipt leaves it. A receipt that says `MessageRateExceeded` is marked `FAILED` and logged as
  `notification.receipt.rate_limited`, but not resent: the notification is already `SENT` and its other phones
  have it, and resending one phone's copy would need per-phone retries the outbox does not have. At our volume
  this should not happen; if the warning shows up regularly, that is the time to add them.
- **Too late.** A notification that waited longer than its type's `ttlSeconds` (the sender was off, or a long outage)
  is `SKIPPED` as `expired`, so a backlog does not arrive at once when sending starts again. Types without a ttl are
  still sent.
- **Once.** Each notification is sent once unless what Expo did with a request is unknown: it did not answer in
  10 seconds, or the process died, or the database stayed down, before the result was written (a failed write is
  tried 3 more times). That request is then sent again, and Expo offers no idempotency key to prevent it. So every
  push carries its notification's id, as `collapseId` on iOS and `tag` on Android: a second copy replaces the first on
  the phone instead of adding to it, though it may sound again. Report pushes carry their event's key instead (§3).
  `collapseId` is not sent to Android, where FCM keeps at most 4 such ids for a phone that is off and drops the rest.
- **One that can't be handled.** An error while one notification is prepared (a type only a newer version knows, after a
  rollback) is logged as `notification.prepare_failed`. It goes back like a refused request, with the same waits and
  attempts, and the others of its batch go out.
- **Slow sends.** No request to Expo starts in the last 30 seconds of a lease: what is left goes back to `PENDING`,
  or to the pass that has taken it over.

| Job                       | When         | Enabled by                                     | Replicas               |
| ------------------------- | ------------ | ---------------------------------------------- | ---------------------- |
| Notification send         | every minute | on unless `NOTIFICATIONS_SENDER_ENABLED=false` | all; claims split work |
| Notification receipts     | every 15 min | on unless `NOTIFICATIONS_SENDER_ENABLED=false` | one at a time          |
| Notification retention    | daily, 05:00 | always                                         | one at a time          |
| Gallery closing reminder  | every 15 min | always                                         | one at a time          |
| Gallery open notify       | every 15 min | always                                         | one at a time          |
| New photos notify         | every 15 min | on unless `NOTIFICATION_NEW_PHOTOS_ENABLED=false` | one at a time       |

The jobs share the quarter hours on purpose: a job that runs in between keeps a sleeping database awake. A new one
runs on them too, or only touches the database when it has something to do.

Every replica schedules these jobs. Send runs everywhere, and the claims keep replicas off each other's rows.
Receipts and retention would repeat the same work on every replica (N replicas, N times the receipt calls to
Expo), so each run first takes a Postgres advisory lock with `pg_try_advisory_xact_lock` (`runExclusively` in
`api/src/prisma/advisory-lock.ts`); a replica that finds it held skips that run and logs its heartbeat with
`ranElsewhere: true`. The gallery jobs and the new photos job take the same kind of lock in their schedulers
([alerting.md](../api/docs/alerting.md#scheduler-heartbeats)); their dedupe keys keep a person from being notified
twice either way.

In the gallery jobs and the new photos job, one event whose push can't be queued is logged
(`event.gallery_open_notify.failed`, `event.gallery_closing_reminder.failed`, `event.new_photos_notify.failed`) and the run carries on with the others. The next run tries it again,
while the gallery is still in the job's window.

## 5. Retention

- Notifications, sent or not, and their deliveries: deleted after `NOTIFICATION_RETENTION_DAYS` (90).
- Phones that have not registered for `NOTIFICATION_DEVICE_STALE_DAYS` (270, FCM's staleness window): deleted.
- An account's notifications and phones go with it, by cascade.

## 6. Setup and testing

Pushes go through our Expo project: `everglow` in the organization `everglow-app`. `mobile/app.json` names it (`owner`,
`extra.eas.projectId`); neither is a secret.

| What                                               | Where it lives                                                                        | Secret |
| -------------------------------------------------- | ------------------------------------------------------------------------------------- | ------ |
| Apple's push key (APNs), for iPhones               | In the Expo project's credentials. Made in a team member's Apple developer account    | Yes    |
| Firebase service account key (FCM V1), for Android | In the Expo project's credentials. Made in our Firebase project                       | Yes    |
| `google-services.json`, for Android                | `mobile/google-services.json` on the computer that builds the app. From Firebase, too | No     |
| `EXPO_ACCESS_TOKEN`, once Expo asks the API for it | In the API's deploy settings                                                          | Yes    |

- **Expo's access token.** Not needed while the Expo project's "enhanced push security" is off: the API sends without
  it, on staging too. Set it before that is switched on.
- **Android's file.** Git ignores it, although it holds no secret: the repo is public. `mobile/app.config.ts` uses it
  when it is there. A build without it, like a fresh clone's and CI's, works in every other way but gets no pushes.
  Only an app bundle, which is what Google Play takes, stops without it and says what to do
  (`mobile/lib/store-build-check.ts`). An APK doesn't stop, so look for the file before you hand one to people. After
  adding it, run `pnpm exec expo prebuild --platform android` in `mobile/` and build again.
- **iPhone.** `expo-notifications` writes the push entitlement as `development`. Xcode makes it `production` in an
  archive for TestFlight or the App Store. Leave the plugin's `mode` alone: a release build put on your own phone
  from Xcode is signed for development and needs `development`.
- **Before the first real push.** Both keys have to be in the Expo project's credentials and `google-services.json` in
  place. Then do the two checks below, on an iPhone and on an Android phone. Expo Go cannot receive pushes on Android;
  use a development build.
- **End to end.** Sign in on a development build, accept the permission prompt, then from `api/`:

  ```bash
  pnpm run notifications:send-test -- <your username>
  ```

  It sends a `TEST` notification to every phone the account has registered and prints what Expo answered.

- **Signing out on a real phone.** Do this on an iPhone and on an Android phone before push is switched on. Tests
  cannot show what Apple and Google do.
  1. For Android, use a build with `google-services.json`: without it the phone can't register for push. Sign in,
     allow notifications, and check that a test push arrives.
  2. Turn on flight mode and sign out. Wait for the welcome screen, which can take about 3 seconds: closed before
     that, the app is still signed in. Then close the app completely and turn flight mode off.
  3. On the iPhone, send a test push to that account before opening the app again: nothing arrives. Android may
     still show one here, because it needs a network to switch push off.
  4. Open the app with a network, then send another: nothing arrives on either phone. Close and open the app, and
     send one more: still nothing.
  5. Sign in again, to the same account and then to another. A test push arrives each time, without touching any
     setting.
  6. Do the same with a session that ended by itself. Use an account with an email and password: Google and Apple
     sign-ins have no Change Password. Change the password in the app on this phone, so that the app signs you out.
     Changing it on another phone does not work for this test: the sign-in here can keep working for up to 24 hours
     ([Credential changes](./credential-changes.md), section 2.1). Send a test push: nothing arrives. Then repeat
     step 5.

- **Against a real Postgres.** The unit and integration suites mock Prisma, so the claim, `SKIP LOCKED`, the lease
  match on `timestamp(3)`, the single-replica locks and the device cap under concurrency are tested by an opt-in
  suite, `api/test/db/notifications.db.spec.ts`: two senders on separate pools never claim the same row, a pass
  that died is recovered once its lease runs out, a pass that lost its lease writes nothing, receipts run on one
  instance, and concurrent registrations keep exactly 10 phones. From `api/`, against an empty migrated database
  (never a shared one; [testing.md](../api/docs/testing.md#database-suite)):

  ```bash
  DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
  ```

  Without `DB_TEST_DATABASE_URL` it is skipped with a message. CI runs it on every API change.
  `api/test/db/report-pushes.db.spec.ts` tests the grouped report pushes the same way, with a controlled clock.

### "Why didn't I get it?"

Find the account's id in the dashboard, and run this in the database's SQL console. It changes nothing:

```sql
SELECT n."createdAt", n.type, n.status, n."lastError", n.attempts, n."nextAttemptAt", n."sentAt",
       d.status AS phone, d.error AS phone_error
FROM "Notification" n
LEFT JOIN "NotificationDelivery" d ON d."notificationId" = n.id
WHERE n."userId" = '<account id>'
ORDER BY n."createdAt" DESC, d."createdAt"
LIMIT 50;
```

There is one line per notification and phone, for the last 90 days (§5):

- **No line at all.** It was never queued: they were not among the people it is for. A closing reminder is only queued
  for someone with a phone registered, so it can also mean that they had none.
- **`PENDING`.** It waits until `nextAttemptAt`, for their morning (§3) or for another try. `lastError` says why the last
  one failed.
- **`SKIPPED`.** It was not sent on purpose, and `lastError` says why: `no_devices` (no phone of theirs is registered,
  most often because notifications are off), `expired`, `not_a_member`, `not_an_organizer`, `account_suspended`,
  and so on (§4).
- **`FAILED`.** It did not go out to any phone, and `lastError` and `phone_error` say why. Most often Expo refused it or
  did not answer. With `invalid_data` or `render_failed` Expo was never asked: the trouble is ours. With
  `attempts_exhausted` the tries themselves broke off, so nobody knows whether Expo was asked.
- **`SENT`.** Expo took it. `phone` says what came of it: `TICKETED`, nobody knows yet, or no answer came within
  a day; `FAILED`, Apple or Google refused it; `DELIVERED`, Apple or Google took it. Whether the phone showed it, nobody
  tells us: it can be off, in a Focus, or have that kind of notification switched off.

## 7. The app

The mobile side lives in `mobile/features/notifications/`.

- **Asking.** When someone joins an event ("Want a reminder before photos are removed?"), or has just created one, over
  its invite ("Want to know when your event needs you?"), and only while the system has not asked yet. Never at
  launch. After a join the slip carries the arrival note ("You’re in the event") on its edge, and the
  event hides its own strip meanwhile. Once the system has asked, the slip never shows again: the row on You is
  the way then. Android 13+ reads the same before the prompt and after one refusal, so there the app keeps
  its own note that it has asked. On an iPhone it goes by what the phone says: a new one restored from a backup has the
  note but was never asked. "Not now" holds for 30 days, then the next event they join or create offers it again. The "Not now" time is kept in the app's documents, not
  the Keychain, so a reinstall (which resets the permission) resets it too. The copy drops the drawing's "when
  people add a batch": no such notification is planned yet.
- **Turning them on later.** You has a row, "Notifications", with On or Off for this phone
  (`hooks/use-notifications-row.ts`). It says nothing until the phone has answered, and reads again on every return to
  the app. A tap asks where the phone still can: when nobody has asked yet, also after "Not now", and on Android after
  a no that isn't final. Allowed, the phone registers on its own; either way the slip above doesn't come any more.
  Otherwise, and when the question fails, a tap opens the phone's settings (`lib/notification-settings.ts`): Android's
  page for the app's notifications, or Everglow's page on an iPhone. That is also where they are turned off. The row
  is about the phone, not the account, so it needs no network. It will open the screen with a switch per kind
  ([EV-142](https://linear.app/mehrshadfb/issue/EV-142)) once that is built.
- **Registering.** Each time an account is ready on the phone (launch, sign-in), when the push token changes, when
  the person allows notifications in the app, and on coming back to the app (notifications turned on in Settings, or
  the phone now in another time zone), but only where notifications are allowed. A simulator or emulator never asks
  for a token. An Android app built without `google-services.json` asks at launch and on coming back, gets none, and
  says nothing. The token listener passes its device token to `getExpoPushTokenAsync`: fetching the token
  again fires the listener again, so calling it bare from there loops. Registrations run one at a time, and a
  device token the API already accepted for the account and time zone is not sent again in the same session.
- **Signing out.** The app unregisters the phone before it clears the session (`lib/before-sign-out.ts`), giving
  up after 3 seconds. It first waits for a registration in flight, so a quick sign-out still removes it, and a
  registration that lands after the account left keeps no id. After deleting the account it skips this: the API
  removed the phones with the account. When the API does not confirm in time, the phone switches its own push
  off. An iPhone should need no network for that. Android does, so what is left is tried again when the network is back,
  when the app comes to the front and at launch. The phone keeps a note of it until a registration has succeeded, not
  only until push is off: registering turns push on again, so when that fails, push goes off again until the next try
  (the next launch, or coming back to the app). Once a registration has succeeded, nothing switches it off. A session that ended by itself, or left with "Use another account", does the
  same; one that only could not be checked (`sessionLeft`) does not. Signing in turns push on again by registering
  the phone. A failing handler never stops the
  Auth0 sign-out. After a sign-out, a deleted account or "Use another account", its messages leave the phone's list too. After an expired
  session they stay for the same person to come back to, and go when someone else signs in.
- **Tapping.** Opens the notification's `url` once an account is signed in and onboarded and the app is past the
  launch redirect, sign-in and onboarding, so the screen opens on top of Home. Only `/events/<id>` and
  `/events/<id>/reports` open, without any query string or hash. A notification opens
  once, by its `notificationId`, whether it woke the app or reached it running. A tap the account had not opened
  yet is dropped when the account is cleared.
- **In the foreground.** An iPhone shows a notification as a banner, without sound. Android shows no banner for one
  without sound. On both it stays in the list. No banner while its event is on screen: that page loads what is new
  instead, without a spinner.
- **Android.** One channel per kind of notification, matching the 14.9 toggles, created from
  `NOTIFICATION_CHANNELS` in `lib/push.ts`: `account` (account notices, `TEST`, required removals), `reports`
  (host reports to check), `event_opens` (an event just opened), and `event_closing` (the day before an event closes),
  at high importance, and `new_photos` (others added photos) at default importance: a sound, but nothing over the
  screen. A type's catalogue `channel` must be one of these ids. Android fixes a
  channel's importance once the phone has created it, so changing one needs a new id. The old `default` channel is
  deleted. The small icon is the Everglow mark in white on transparent (`assets/images/notification-icon.png`),
  tinted with the stamp colour (`app.json`).
- **Android repeats a tap.** When it has closed an app that a notification started, and someone opens that app from the
  recent apps, the tap comes again. So the last 50 opened are kept on disk until the account is cleared, and none of
  them opens twice (`lib/notification-taps.ts`).
