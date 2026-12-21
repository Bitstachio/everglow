# Usage numbers

Numbers the API keeps for the admin dashboard's charts, because they are gone otherwise: closing a gallery deletes its photo rows. They are counts only. No table here holds an account id, a title or anything a person wrote, and nothing follows what one account does.

Nothing reads them yet. The dashboard's endpoints come later ([EV-130](https://linear.app/mehrshadfb/issue/EV-130)).

## When a gallery closes: `GallerySummary`

One row per event, written when its gallery closes, or when the event is deleted before that.

| Column                             | What it holds                                                                                                                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eventId`                          | The event, or null once it is deleted. The numbers stay.                                                                                                                              |
| `planId`                           | The plan version the event was on ([event-quotas.md](./event-quotas.md#how-its-built)).                                                                                               |
| `openedAt`, `closedAt`             | When the gallery opened and closed. `closedAt` is the gallery's close time, not the moment the job got to it. `openedAt` is null when the event ended before its gallery ever opened. |
| `deactivated`                      | Whether an organizer closed it early.                                                                                                                                                 |
| `memberLimit`, `storageLimitBytes` | The limits it had then, bonus storage included. Null means no limit.                                                                                                                  |
| `members`, `organizers`            | Everyone in the event, and how many of them were organizers.                                                                                                                          |
| `contributors`                     | How many different people its photos are from.                                                                                                                                        |
| `photos`, `bytes`                  | Its READY photos and the bytes of their originals. Unfinished uploads don't count.                                                                                                    |

**No photo goes without it.** The close job writes the row in the transaction that marks the gallery closed (`galleryClosedAt`), and removes photos only after that commits. If the row can't be written, the gallery isn't closed either, and the next hourly run tries again ([photos-architecture.md §12](./photos-architecture.md#12-gallery-close)).

**Every way a gallery ends is covered** by one function, `saveGallerySummary` (`api/src/photos/gallery-summary.ts`). The first call for an event writes the row; later ones change nothing.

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
