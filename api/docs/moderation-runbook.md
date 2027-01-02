# Moderation runbook

What a platform moderator does when an alert fires. The design behind it is [docs/moderation.md](../../docs/moderation.md); this page is the procedure. Pending the legal review in EV-62, so check with the lawyer before relying on the legal parts.

## Before anything: who is a moderator

A platform moderator is someone in the `Staff` table with the role `MODERATOR` or `ADMIN` who isn't disabled. They don't need an account in the app. No endpoint adds or changes staff, so do it here, and keep the list short.

**To add someone**, from `api/`:

1. They try to sign in to the dashboard with Google. They are refused, but Auth0 knows them from then on.
2. Copy their id from Auth0, under User Management > Users. It starts with `google-oauth2|`.
3. Run this with `DATABASE_URL` set to the environment's database. It shows which one that is, and asks before it saves:

```sh
pnpm run staff:create --auth-id "google-oauth2|1234567890" --name "Alex Smith" --role MODERATOR
```

**To change or remove someone**, in the database. Never delete the row: what they decided points to it.

```sql
SELECT id, name, role, "disabledAt" FROM "Staff" ORDER BY name;
UPDATE "Staff" SET role = 'ADMIN', "updatedAt" = now() WHERE id = '<staff id>';
UPDATE "Staff" SET "disabledAt" = now(), "updatedAt" = now() WHERE id = '<staff id>'; -- keeps them out
UPDATE "Staff" SET "disabledAt" = NULL, "updatedAt" = now() WHERE id = '<staff id>';  -- lets them back in
```

| Role        | For                       | Can do                                                          |
| ----------- | ------------------------- | --------------------------------------------------------------- |
| `MODERATOR` | Whoever moderates         | Everything on this page                                         |
| `ADMIN`     | Whoever runs the platform | The same. What only an admin may do will come with its endpoint |

Everything here about a moderator holds for an admin too: their own case goes to someone else, and either can take the other's.

**A moderator who uses the app should sign in there with the same Google account.** That is how the API knows which reports, events and accounts are their own case. With another sign-in it can't tell, so they have to leave their own case to someone else without being stopped.

`Staff` is read on every request (`PlatformModeratorGuard`), so disabling someone takes effect at once. Every `/admin` action is logged with the staff id. Opening a report, looking at its evidence, every verdict, hold and report to the authorities, and every change to an event or an account are also kept for good in the audit log ([moderation.md §8](../../docs/moderation.md#the-audit-log)). Listing the queue, looking up accounts, events and their members, and reading the audit log are only logged, and log lines are deleted after 30 days.

The app account of a moderator or admin can't be suspended or deleted from `/admin`, by themselves or by anyone else (403 `CANNOT_SUSPEND_MODERATOR`, `CANNOT_DELETE_MODERATOR`). To do it, disable them first. Suspending the account alone wouldn't keep them out of `/admin`.

**Before you add someone who uses the app, decide the open reports about them** (`GET /admin/reports?subjectUserId=…`), and those about the events they organize (their account's page lists them). From then on only a decision on each report closes it. **When you disable them**, reports about them close along with other decisions again, as for anyone.

**A report about a moderator stays open until you decide that very report**, whatever else you did: suspending or deleting the event, removing the photo or the person, or deciding another report about them. `TARGET_IS_MODERATOR` in `escalationReasons` usually says so. Nothing went wrong: open each one and close it with `UPHOLD`, a removal or `DISMISS`. For an intimate image it is `REMOVE_PHOTO` or `DISMISS`, never `UPHOLD`. They all stay open so that the moderator can't tell from that what they were reported for ([moderation.md §3](../../docs/moderation.md#reports-about-a-moderator)).

**Leave your own case to another moderator.** A report you filed, one about you, or one about an event you organize answers 403 `CANNOT_RESOLVE_OWN_REPORT`. So do the actions on such an event, and suspending or deleting an account you have an open report about, with 403 `CANNOT_DECIDE_OWN_CASE`. Ask another moderator to take it, well before any deadline. If every moderator is part of it, or you are the only one, it waits: the owner adds someone who is no part of it (above). An alert line about it says `nobodyFree: true`.

**While a report about you is open, you can't suspend or delete any account**, nor remove a member from the event it is about: 403 `OWN_REPORT_WAITS`, whoever it is. This doesn't mean that they reported you. The answer is the same for everyone, so that it tells you nothing. Ask another moderator to do it, and to decide the report about you: then you can again. Photos can still be removed and other events suspended ([moderation.md §8](../../docs/moderation.md)).

**When two moderators are both reported in one event and there is no third,** neither can remove the other while both reports are open. The owner adds a third person (above), who decides both.

**A report about you stays shut to you**: opening it, its evidence, its hold and its authority report answer 403 `CANNOT_HANDLE_OWN_REPORT`. `GET /admin/reports` lists it under `aboutCaller`, with its id. Send the id to another moderator the same day.

**When the other moderator doesn't react**, nothing opens by itself, however late it gets. The report pages when it is filed if it is severe, and an intimate-image one pages again at 36 and 48 hours. Have more than one moderator read the alert emails (`alert_emails` in [`infra/new-relic`](../../infra/new-relic/README.md)), so a case about one of them doesn't depend on them passing it on. Before the 48 hours are over:

1. Reach the other moderator by phone, with the report id.
2. If you can't, the owner adds someone else as staff (above). They can act at once.

## Signing in to /admin

- **Where `AUTH0_ADMIN_CLIENT_ID` is set**, `/admin` takes only a token of the admin dashboard. The phone app's token answers 403 `TOKEN_NOT_FOR_ROUTE` there, whoever holds it.
- **Where it isn't**, there is no dashboard yet: work by hand with the access token of a moderator's phone app sign-in, made with the Google account they are staff with. The API logs `auth.dashboard_client.not_configured` at boot as a reminder.

Signing in to the dashboard creates nothing. Anyone who isn't staff, or was disabled, gets 403 `PLATFORM_MODERATOR_ONLY`, whatever account they have in the app ([authentication.md §2.2](../../docs/authentication.md#22-whose-tokens-each-route-takes)).

### Setting up the dashboard's sign-in

Once per Auth0 tenant, by the owner:

1. **Make the application** with Terraform, as [infra/auth0/README.md](../../infra/auth0/README.md#the-admin-dashboard) describes. It may use only Google and only our API, for a person and never as a machine.
2. **Turn on 2-Step Verification for every staff Google account.** Auth0 can't check this and neither can the API, so look at each account yourself. It is the only second factor the dashboard has.
3. **Add each moderator** as staff, with that Google account ([above](#before-anything-who-is-a-moderator)).
4. **Set `AUTH0_ADMIN_CLIENT_ID`** to the application's client id on the API and deploy. The dashboard's sign-in works from then on, and phone app tokens stop working there, so finish step 3 for at least one moderator first. The API doesn't start if it equals `AUTH0_NATIVE_CLIENT_ID`.

To go back, unset it and deploy.

## The tools

| Endpoint                                        | Does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/me`                                 | Who you are signed in as, and your role: `MODERATOR` or `ADMIN`                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `GET /admin/users`                              | Find an account: `?q=` a part of its username or its id, `?status=SUSPENDED` or `DELETING`. Newest first. Logged with your id (`user.listed`), without the search text                                                                                                                                                                                                                                                                                                                |
| `GET /admin/users/:userId`                      | One account: its events and roles, its bans, and how many reports and blocks it made and received. `/events` lists its further events. Logged with your id (`user.viewed`, `user.events.listed`)                                                                                                                                                                                                                                                                                      |
| `GET /admin/events`                             | Find an event: `?q=` a part of its title or its id, `?status=UNDER_REVIEW` or `SUSPENDED`, `?galleryState=OPEN`. Newest first, with who runs it, how full it is and its open reports. Logged with your id (`event.listed`), without the search text                                                                                                                                                                                                                                   |
| `GET /admin/events/:eventId`                    | One event: its schedule, how full it is, its open reports by queue, its organizers and members. `/members` lists its further members. Logged with your id (`event.viewed`, `event.members.listed`)                                                                                                                                                                                                                                                                                    |
| `GET /admin/audit-log`                          | What moderators and admins did, newest first. `?actorId=`, `?action=` (repeat it for several), `?createdAfter=` and `?createdBefore=`. What others did in your own case is left out                                                                                                                                                                                                                                                                                                   |
| `GET /admin/reports`                            | The platform's OPEN reports, oldest first. `?queue=`, `?status=` and `?reason=` (repeat each for several), `?eventId=`, `?reporterId=`, `?subjectUserId=` and `?search=` (event title or report id) to look elsewhere. `?sort=TIME_LEFT` puts the most urgent first, by `dueAt`; `?sort=RECENTLY_CLOSED` the last closed. Reports about you come apart, under `aboutCaller`                                                                                                           |
| `GET /admin/reports/:reportId`                  | One report, with who filed it, why it is here, its evidence summary, `removalDueAt` and `authorityReportedAt`. Logged with your id (`report.viewed`)                                                                                                                                                                                                                                                                                                                                  |
| `GET /admin/reports/:reportId/evidence`         | The reported image itself, streamed by the API, never cached. Every look is logged with your id (`report.evidence.viewed`); a child-safety look pages. Closed reports open only while held. 10 a minute                                                                                                                                                                                                                                                                               |
| `PATCH /admin/reports/:reportId`                | `REMOVE_PHOTO`, `REMOVE_MEMBER` (with `photos`), or `DISMISS` with `{ shown: { loss, newestTargetReportAt } }`, the report's `lossIfDismissed` and `newestTargetReportAt`. Closes every OPEN report on the target, except child-safety ones when it decides something else. `UPHOLD` closes one report about a member or an event as right, once they have been dealt with: for child safety, or about a moderator                                                                    |
| `PUT /admin/reports/:reportId/hold`             | `{ until, reason, shown: { status, holdUntil, holdReason, authorityReportedAt } }`: keep the report and its evidence past the retention window. `until` in the future, at most 3 years away. `shown` is what the report shows now, null where it has none                                                                                                                                                                                                                             |
| `DELETE /admin/reports/:reportId/hold`          | Release the hold (never below a year from an authority report). The copy of an intimate image that was removed is deleted at once, whatever this report is about. Takes what the report shows now: `?status=`, with `&holdUntil=`, `&holdReason=` and `&authorityReportedAt=`, each left out when it is null                                                                                                                                                                          |
| `PUT /admin/reports/:reportId/authority-report` | `{ reference, submittedAt?, shown: { authorityReference, authorityReportedAt } }`: record a CyberTipline or police report; holds it at least a year from submission. `shown` is what the report shows now, both null when there is none                                                                                                                                                                                                                                               |
| `POST /admin/events/:eventId/lift-review`       | `{ shown: { underReviewAt, loss } }`: end an event's review. Its reports stay open, but only a report on a photo keeps that photo: the others go once the gallery has closed. `loss` is the event's `lossIfReviewEnds`: the photos, and maybe the event, that are deleted soon after                                                                                                                                                                                                  |
| `POST /admin/events/:eventId/suspend`           | Hide the event's photos, cover and description; make it read-only. Its photos are kept until you restore or delete it, also after its gallery closes. Only an event nobody is in can be lost: when the reports this closes are all that keeps it, it is deleted within a day. Then send what the event says, `{ shown: { loss } }` with its `lossIfSuspended`; without it you get 409                                                                                                 |
| `POST /admin/events/:eventId/restore`           | `{ shown: { suspendedAt, underReviewAt, newestEventReportAt, loss } }`, as the event shows them, with its `lossIfRestored` as `loss`: lift a suspension; dismiss the reports about the event. The review ends too, unless a report about the event stays open. Its gallery gets back the days the suspension took, and opens again with its photos if it closed meanwhile. One that had closed before, or that an organizer closed early, stays closed and is emptied within the hour |
| `PATCH /admin/events/:eventId`                  | `{ title, shown: { title } }`: change the event's title. `shown` has the title as it is now. Its description isn't shown to staff and can't be changed                                                                                                                                                                                                                                                                                                                                |
| `DELETE /admin/events/:eventId/cover`           | `?coverVersion=`, as the event shows it now: remove the cover (copied to evidence first)                                                                                                                                                                                                                                                                                                                                                                                              |
| `DELETE /admin/events/:eventId`                 | Delete the event, closing its OPEN reports as `EVENT_DELETED`, except the child-safety ones and those about a moderator                                                                                                                                                                                                                                                                                                                                                               |
| `POST /admin/users/:userId/suspend`             | Suspend an account everywhere, and the events it organizes alone                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `POST /admin/users/:userId/unsuspend`           | `{ shown: { suspendedAt } }`, as the account shows it, or null when all you have is a deleted account's id: lift an account's suspension (its events stay suspended until restored). Takes a deleted account's id too                                                                                                                                                                                                                                                                 |
| `DELETE /admin/users/:userId`                   | `?photos=KEEP` or `DELETE`, required: delete an account for the person it belongs to, for good ([how](#someone-asks-by-email-to-delete-their-account))                                                                                                                                                                                                                                                                                                                                |

**409 `CHANGED_SINCE_SHOWN`** means that the report, event or account changed after you opened it, or that the decision would now delete more than it said, and that nothing was done. `lastChange` says which moderator changed it, when that is known. Open it again and decide from what it shows now.

**Look only as far as you need.** Open the evidence only to decide, and never save, copy or forward it. Every look is logged and alerted under your id, and so is every read of the bucket by anyone but the API ([photo-privacy.md](../../docs/photo-privacy.md)).

## Every escalated report: within 24 hours

`report.escalated` raises a ticket, and `report.stale` fires once for any report that has waited 24 hours in the platform's queue. A report still OPEN a week after filing comes back in a weekly `report.stale` with `reminder: true` until someone closes it. Each escalated report has its own email with the report's id and reason (for `report.stale`, the ids are in the log lines it links to). Open it in the platform queue to see who filed it and whom it is about.

1. Open it with `GET /admin/reports/:reportId`. `escalationReasons` says why it reached you.
2. Look at the evidence if the reason needs it.
3. Decide with `PATCH /admin/reports/:reportId`:
   - **Violates the terms:** `REMOVE_PHOTO` for a photo, `REMOVE_MEMBER` for a person (`photos: DELETE` to remove all their photos in the event). On a photo that is already gone, `REMOVE_PHOTO` upholds the report. On a report about a person that keeps their profile picture, `REMOVE_PHOTO` removes that picture and leaves them in the event. It works after the event or the account is gone too, so a true report never has to be dismissed. When `memberHasAnotherPicture` is true, they have a newer picture that nobody has judged yet: look at it too.
   - **Doesn't:** `DISMISS`. A photo hidden by its reports comes back. After the gallery has closed it is deleted instead, as are all the event's photos once its last event report is dismissed: `lossIfDismissed` on the report says how many. It also says when the event itself would go, because nobody is in it any more. A `DISMISS` sends it back, null included. When it answers 409 `CHANGED_SINCE_SHOWN`, more would go now, or someone filed another report on the same photo or member: read that one first.
4. For a report about the event itself, decide on the event:
   - **Fine:** `POST /admin/events/:eventId/restore` dismisses its event reports and lifts the review. When one of them stays open, because it is about child safety, an intimate image or a moderator, the event comes back under review: decide that report, and the review ends when you dismiss the last one. After a `REMOVE_PHOTO`, end it yourself. Dismissing the last OPEN event report with `PATCH` lifts the review as well.
   - **Fixable:** change the title or remove the cover, then restore. A description can't be fixed: staff don't see it. If the reporter's note says it is the problem, keep the event suspended, which hides it from everyone.
   - **An intimate-image report on the cover:** decide it on its own with `PATCH /admin/reports/:reportId`, whatever happens to the event. `REMOVE_PHOTO` removes the reported cover and every identical photo; `DISMISS` keeps it. When `eventHasAnotherCover` is true, the event has a cover that nobody has judged yet: look at it too. Suspending or restoring the event leaves this report open.
   - **A child-safety report about the event:** it stays open through all of these. Follow the child-safety steps below: `UPHOLD` it once the event is suspended or deleted, or `DISMISS` it.
   - **Not acceptable:** `POST /admin/events/:eventId/suspend`, or `DELETE /admin/events/:eventId`.
5. **Repeat offenders**, and anyone who targets others across events: `POST /admin/users/:userId/suspend`.

## Lifting a suspension

`POST /admin/users/:userId/unsuspend` with the `suspendedAt` that `GET /admin/users/:userId` shows, then restore the account's events one by one: until then they stay suspended and their photos are kept. 204 means the person isn't suspended any more.

An old report may name an account that has since been deleted. Use that id, with `suspendedAt: null`: the suspension is lifted from what the deletion left behind, or from the account the person signed in to since. 404 means nothing under that id can be lifted: the person's new account was suspended for something else, or the deletion is too long ago to trace. To find the new account, ask the database:

```sql
SELECT u.id, u."suspendedAt" < u."createdAt" AS carried_over FROM "User" u
JOIN "DeletedProviderSub" d ON d."providerSubHash" = encode(sha256(convert_to(u."providerSub", 'UTF8')), 'hex')
WHERE d."formerUserId" = '<old user id>';
```

`carried_over` is true when the suspension came from the old account, false when the new one was suspended for something else, and empty when it isn't suspended. No row means the person hasn't signed in again, or the record of the deletion is gone. If the person came back in the last 30 days, the logs still say so: search for `user.account.suspension_carried_over` with the old id as `formerUserId`, and `userId` is the new account. Check why that one is suspended before you lift it.

## Someone asks by email to delete their account

For someone who can't use the app. In the app they can do it themselves, also while suspended. The hourly job that finishes deletions has to be on (`ACCOUNT_DELETION_RECONCILER_ENABLED=true`): it also cleans up files that couldn't be deleted at once. A deletion can't be undone, and a username is public, so the username alone proves nothing.

1. **Check that the request comes from the account's owner.** The dashboard never shows an email address, so the owner looks it up: find that address in Auth0 (User Management → Users) and copy its `user_id`, then check that the username belongs to it. No row means it isn't their account, or not that one: ask them which address they sign in with.

   ```sql
   SELECT u.id FROM "User" u JOIN "UserDetails" d ON d."userId" = u.id
   WHERE d.username = '<username>' AND u."providerSub" = '<Auth0 user_id>';
   ```

2. **Write a new email to the address in Auth0**, not a reply, because a sender's address can be faked. Ask them to confirm, and what happens to their photos. Go on only when they answer that email. `KEEP` leaves them in the events, without their name. `DELETE` removes them everywhere.
3. **Look the account up by its username** (`GET /admin/users?q=…`), and check that its id is the one from step 1.
4. **Delete it**: `DELETE /admin/users/:userId?photos=KEEP` or `photos=DELETE`. 503 `ACCOUNT_DELETION_UNAVAILABLE` means that nothing was changed: try again later. After any other error, send the same request again: it goes on where the deletion stopped. The photo choice made first counts, also when the person had started the deletion in the app.
5. **Answer them** once the account can't be found any more.

## Child safety (`child_safety`): pages, act now

A `CHILD_SAFETY` report is hidden from everyone, organizers included, and held for a year from the moment it was filed.

**Only your decision on it closes it.** Removing the photo or the person for another reason, suspending the account or the event, and restoring or deleting the event leave it OPEN, with its evidence. So one can still be waiting for you after its photo is gone: go through the steps below all the same.

1. Look only as far as needed to judge whether it is apparent child sexual abuse material. Don't copy, forward or download it.
2. **If it is:**
   1. Report it to the **NCMEC CyberTipline** "as soon as reasonably possible" (18 U.S.C. §2258A). Use the provider account set up for Everglow. Registration is a one-time task for the owner.
   2. For a Canadian user or event, report it to **Cybertip.ca**, and notify the police (S.C. 2011, c. 4).
   3. Record the reference: `PUT /admin/reports/:reportId/authority-report` with `{ reference, submittedAt, shown }` (above). It replaces what was recorded before, so with more than one number write them all. That stores `authorityReportedAt` and holds the report and its evidence until the later of its current hold and a year from the submission.
   4. Remove the content: `PATCH` with `REMOVE_MEMBER` and `photos: DELETE`. Child-safety reports on their other photos stay open: look at each, and uphold it with `REMOVE_PHOTO`, which works on a photo that is gone too. The evidence copy is kept under the hold. Every identical copy of the photo in any event, and every cover and profile picture that is one, is removed with it, each under its own `CHILD_SAFETY` report that is already actioned, held for a year, and pages. Each page is a copy uploaded by someone else, or by the same person elsewhere. Find it with `GET /admin/reports?status=ACTIONED`, and handle its uploader with steps 2.1 to 2.3 and 2.5 on that report.
   5. Suspend the account: `POST /admin/users/:userId/suspend`. It closes their ordinary member reports; their photo reports stay open, so remove those photos with step 4 first.
   6. **If the report is still open and is about a person or an event, close it as right:** `PATCH` with `UPHOLD`. It answers 422 until the account or event is suspended or gone, or the person is removed from the event, and says which to do. Never dismiss a report that was right. Before you close it, check that step 2.3 is done: nothing in `UPHOLD` asks for the reference, and `authorityReportedAt` stays null without one.
   7. Tell nobody involved why. Nothing the person sees may prejudice an investigation.
3. **If it isn't:** `DISMISS` it. If it is still objectionable, use the ordinary verdicts instead.

## Intimate image shared without consent (`intimate_image`): pages, 48 hours

The TAKE IT DOWN Act requires removal within 48 hours of a valid request (47 U.S.C. §223a). The report hides the image from everyone at once; the deadline is the report's `removalDueAt`, 48 hours after filing. `report.removal_due_soon` pages at 36 hours and `report.removal_overdue` at 48 if it is still OPEN. If it is about you, hand it on at once: "A report about you stays shut to you", above.

1. Check it is plausibly the person shown asking. A request by the person shown is enough. You don't have to prove it.
2. `PATCH` with `REMOVE_PHOTO`. Removing it also deletes our evidence copies of it, those of other reports on the same image included, and keeps only the hash, so we don't hold a copy of the image the person asked us to remove. Only a report under a hold and a child-safety report keep theirs. On an event's cover it removes the cover, and on a profile picture that picture. Either way every identical photo in any event goes too, and every identical cover and profile picture, for good, so judge the image first.
   - **A report about an identical profile picture may have no copy of its own**, only the hash, when the person's own deletion came first. That is expected: the hash is enough to refuse the same file.

### A request by email

Someone who isn't in the event writes to safety@everglow.social. **The 48 hours run from their email**, and no alarm runs until there is a report, so look at that inbox every day and do this the same day. It takes two moderators, because nobody decides on a report they filed.

1. Check that the email has what the [takedown page](https://everglow.social/en/takedown) asks for. If something is missing, ask for it.
2. Look the event up in the dashboard for an open report on that photo.
   - **Its reason is Intimate image shared without consent:** decide it, as above, and go to step 6. One moderator can do that alone.
   - **It is for child safety:** never dismiss it for this. Follow "Child safety" above.
   - **It has another reason:** don't remove the photo with it, or copies in other events stay up. If the photo is hidden in the app, join first, dismiss that report, and do step 4 at once, because everyone can see the photo until then. If it isn't hidden, go on with step 3.
3. The first moderator opens the event's invite link in the app, joins, and looks for the photo. Look only as far as you need to. The people in the event see your name in the guest list until you leave.
4. Report it there as **Intimate image shared without consent**. It is hidden from everyone at once, and the alarms start.
5. The second moderator decides on it in the dashboard, as above. The deadline shown there counts from the report, so go by the time of the email.
6. The first moderator leaves the event, and answers the person.

**If something doesn't work:**

- **You can't join, or can't see the photo**, because you were removed or somebody blocked you: another moderator tries.
- **The link doesn't work, or you can't tell which photo it is:** suspend the event in the dashboard. That hides all its photos from everyone, you included, while you ask the person for a working link or more details. Then restore the event, join it if you hadn't, and report the photo right away.
- **The event is under review**, so nobody can join: decide its open reports first.
- **The event is full**, so nobody can join: suspend it, which hides everything, and ask the owner. Don't delete it: copies of the photo in other events would stay up.

An email about a child at risk goes the same way: report the photo as **A child is at risk**, then follow "Child safety" above. If you can't find it, suspend the event at once.

## Law enforcement and legal requests

- **Preservation request** (18 U.S.C. §2703(f), 90 days, renewable): find the reports involved and `PUT .../hold` with `reason: LAW_ENFORCEMENT` until the requested date.
- **Legal process for content:** content goes only to police or a court, under the process they send (Stored Communications Act §2702). Get the lawyer's sign-off first.
- **A victim asking for proof:** confirm what they reported and when. Content goes only to police or a court.

## Retention

- Closed reports and their evidence are deleted a year after they close (`REPORT_RETENTION_DAYS`), by the evidence job (`MODERATION_EVIDENCE_JOB_ENABLED`).
- An OPEN report whose photo, account or event is gone, and that isn't held, is closed by the same job as `TARGET_GONE` a year after it was filed, so a missed report can't keep evidence for ever. Act on it before then: the weekly `report.stale` reminder names it.
- An event left with no members by an account deletion is deleted by the job once its last report is closed and its review lifted. Its reports and their evidence stay.
- A hold keeps them until its `holdUntil`, at most 3 years ahead. `report.hold.lapsed` raises a ticket the day after a hold runs out: renew it if the preservation request or legal advice still applies, otherwise leave it and the purge takes the report on schedule.
