# Voice and words

How Everglow talks. The app is drawn as a contact sheet, but the copy uses plain words: an event, its photos, an invite. The film look stays in the visuals (edge print, grain, stamps); people should not have to learn a metaphor to find the invite. This is the reference for mobile copy (screens, error messages in `mobile/locales/`) and, later, push notifications. The design is in [EV-133](https://linear.app/mehrshadfb/issue/EV-133); this doc is [EV-143](https://linear.app/mehrshadfb/issue/EV-143).

## Words

| In the code and API          | In the app                    | Example                                            |
| ---------------------------- | ----------------------------- | -------------------------------------------------- |
| event                        | event, or its name            | "Sam & Jo's wedding", "Start an event"             |
| photo on the event           | photo                         | "148 photos", "Delete 2 photos?"                   |
| photo in the phone's library | photo                         | "Add photos", "Saved to your phone"                |
| gallery open / closed        | the event is open / closed    | "This event has closed."                           |
| gallery length               | duration: 3, 7, 14 or 30 days | "Duration"                                         |
| organizer                    | organizer                     | "Only organizers can do that."                     |
| participant                  | participant                   | "Join and add photos"                              |
| viewer                       | viewer                        | "Join and see photos"                              |
| member, members              | in the event                  | "You're already in this event."                    |
| invite link, QR code         | invite                        | "Reset which invite?"                              |
| deactivate                   | end the event                 | "End the event now, or wait for it to close."      |
| uploading                    | uploading                     | "2 of 5 uploaded"                                  |
| upload failed                | didn't upload                 | "3 didn't upload"                                  |
| put a photo in the event     | add; the app uploads          | "Add the 3 smallest now."                          |
| photo taken out              | deleted                       | "Deleted for everyone."                            |
| person taken out             | removed                       | "You were removed from this event."                |
| storage                      | space, with the real numbers  | "Only space for 3 of 5. 0.1 GB left."              |
| storage used up              | no space left                 | "No space left for photos"                         |
| no place for more people     | full                          | "This event is full."                              |
| profile                      | profile                       | "Finish setting up your profile"                   |
| under review                 | on hold                       | "This event is on hold while Everglow reviews it." |

### The product in one line

The app says event and photos; it never says album. The website's one-line pitch may say "a shared album for your event" (the hero's eyebrow and the page description), because that is the idea people already know. Everywhere else, on the site too, it is an event and its photos: "the event stays open", not "the album stays open".

Avoid the old film words in new copy: roll, frame, film, envelope, developing, room (for storage) and lab card.
"Full" is for people. The round button that adds photos says it too when the storage is used up: nothing longer fits in it.
Avoid "gallery" too: people see photos, in an event.
"Removed" for a photo is only for one that a person took down after a report, as in "A photo was removed". A cover and a
profile picture are also removed: the event and the person stay.
"Make room" for people, as in "Ask an organizer to make room", is plain English and stays.

## Plain words for the hard parts

Plain words matter most for:

- **Safety and the law:** reporting, blocking, suspension, child safety. "Report", "block", "suspended".
  Say why only when it is true every time: an event is also suspended when its only organizer's account is.
- **Deletion:** say exactly what goes and for whom. "They're deleted for everyone. This can't be undone."
- **Accounts and sign-in:** username, email, password, delete account.

If a word could leave someone unsure what will happen, pick a plainer one.

## Tone

- Short and a little dry, the way a photo lab writes a note: "Pick up by 17 Nov, then it's gone."
- Say what happened, then what to do: "You were removed from this event. Only an organizer can let you back in."
- Name who did something only when it can't have been anyone else. An organizer or an Everglow moderator can remove a
  person, a photo or a cover, so say "You were removed", not "An organizer removed you".
- Real numbers as they are: "1.2 GB of 3 GB". Never turn storage into a number of photos.
- Words that fit the number, buttons included: "Delete this photo?" with "Delete it", "Delete 3 photos?" with "Delete them". In the locale files that is a `_one` and an `_other` form.
- Never imply photos survive a closed event.
- Don't hard-code plan limits in copy ("2 events", "30 people"). Read them from the API, or leave the number out, so paid plans don't need new strings.
- No exclamation marks and no emoji.

## Less on the page

Screens stay light. Before adding a line, check what the screen already says.

- One short label per section ("Duration"), not a label plus an explanation.
- Don't say the same thing twice: if the line below says "Photos kept until Fri, 15 Jan", the heading doesn't need "how long people can add photos".
- Prefer showing over labelling: the cover is a print pinned to the event's label, not a section with a heading.
- No hints for what people will see for themselves ("Shows on Home, the invite and the top of the event").
- Keep the one fact people need to decide: "Photos kept until Sat, 14 Nov, then deleted for everyone".
- The drawings can be wordier than this; cut to this rule and note the difference in the PR.

## Push notifications

Copy lives in `api/src/notifications/notification-catalogue.ts`. Same tone as the rest of this doc: short, dry, no
exclamation marks, no reporter name, event title, or other text a person typed (the push carries ids only; the tap
opens the event).

| Type              | Title (en)                     | Body (en)                                                                                |
| ----------------- | ------------------------------ | ---------------------------------------------------------------------------------------- |
| `TEST`            | Everglow                       | Test notification. If you can read this, notifications reach this phone.                 |
| `REPORT_TO_CHECK` | A report to check              | Open the event's reports to decide.                                                      |
|                   | 20 reports to check            | 3 photos are hidden until you review them. (One: A photo is hidden until you review it.) |
| `PHOTO_HIDDEN`    | A photo is hidden              | It stays hidden until you review it.                                                     |
| `PHOTO_REMOVED`   | A photo was removed            | One of your photos was removed from an event.                                            |
| `MEMBER_REMOVED`  | You were removed from an event | Only an organizer can let you back in.                                                   |
| `GALLERY_OPENED`  | An event is open               | Add your photos.                                                                         |
|                   |                                | For a viewer: See the photos as people add them.                                         |
| `GALLERY_CLOSING` | An event closes tomorrow       | You can't see the photos after that. Save the ones you want.                             |
|                   | An event closes today          | You can't see the photos after that. Save the ones you want.                             |
|                   | An event closes in 7 days      | You can't see the photos after that. Save the ones you want.                             |
| `NEW_PHOTOS`      | An event has 34 photos         | Add yours. (Added some already: See what others added. For a viewer: Have a look.)       |
|                   | An event has 1 photo           | The same.                                                                                |
