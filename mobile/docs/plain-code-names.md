# Proposal: plain names in the mobile code

Status: approved. The renames ship as stacked PRs on top of this doc, one per section. Owner: Barbod.

#354 replaced the film words in the app's copy with plain ones (event, photo, duration) because people read roll, frame and film as video. Its notes left code names (files, components, test IDs, routes) as a follow-up. This is that follow-up: the full list of what would be renamed, so it can be agreed before anyone moves files.

The app hasn't been released, so nothing here needs to stay compatible with old installs: saved keys and file paths on the phone are renamed too.

Film pieces the design no longer uses are deleted, not renamed (see [Remove first](#remove-first)). The rename PRs leave those files alone, so Barbod's removal can land before or after them.

## Word map

Every rename below follows this map. Local variables, props, comments and test names follow it too.

| Film word                               | Plain word            |
| --------------------------------------- | --------------------- |
| roll                                    | event                 |
| frame (a photo on an event)             | photo                 |
| contact sheet, sheet (the photo grid)   | gallery               |
| film (how long a gallery stays open)    | duration              |
| tray                                    | upload queue, uploads |
| developing, developed                   | uploading, uploaded   |
| envelope (the invite)                   | invite                |
| lab card                                | profile card          |
| cut the roll                            | end early             |
| unexposed                               | not open yet          |
| slip (a confirm card in a bottom sheet) | dialog                |

## Remove first

Event cards already dropped the film strips, so the strip is removed, along with every screen that still draws one. Nothing in this group gets a new name. Barbod is doing this removal before any rename PR.

| Goes away                                                                                                            | Used today by                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `components/ui/film-strip.tsx`: `FilmStrip`, `StripFrame`, `Sprockets`, with its test and test ID `film-strip-photo` | `cant-connect-screen.tsx`, `welcome-screen.tsx`, `events-screen.tsx` (first-event strip), `unexposed-roll.tsx`, `tray-row.tsx` (sprockets), the design kit |
| `features/events/components/cut-strip.tsx`: `CutStrip`                                                               | `cut-roll-screen.tsx`, with `cutFrames` in `use-cut-roll-screen.ts`                                                                                        |
| `features/events/components/unexposed-roll.tsx`: `UnexposedRoll` (the empty grid of blank film frames)               | `event-detail-screen.tsx`, before an event opens and after its photos are gone. EV-258 wants these states to work without film empty-frames                |
| `components/roll-card.tsx`, `hooks/use-roll-preview.ts`, with their tests                                            | nothing since the full-bleed Home cards (#355)                                                                                                             |

Each screen that loses its strip either shows nothing in its place or gets the plain look the redesign uses. That is a design call for the removal PR, not this doc.

The same rule applies to anything else in the lists below: if a piece is on its way out, delete it instead of renaming it. Open question 1 lists the film-look pieces that might be next.

## 1. Shared UI (`components/ui/`)

| Now                                                  | Proposed                                                 |
| ---------------------------------------------------- | -------------------------------------------------------- |
| `contact-frame.tsx`: `ContactFrame`, `developLook`   | `photo-tile.tsx`: `PhotoTile`, `uploadingLook`           |
| `film-box.tsx`: `FilmBox`, `FilmOption`              | `duration-option.tsx`: `DurationOption`, `DurationValue` |
| `frame-counter.tsx`: `FrameCounter`                  | `photo-counter.tsx`: `PhotoCounter`                      |
| `lab-card.tsx`: `LabCard`                            | `profile-card.tsx`: `ProfileCard`                        |
| `lab-envelope.tsx`: `LabEnvelope`, `LabEnvelopeBack` | `invite-card.tsx`: `InviteCard`, `InviteCardBack`        |
| `lab-ticket.tsx`: `LabTicket`                        | `checklist-card.tsx`: `ChecklistCard`                    |
| `roll-call-row.tsx`: `RollCallRow`                   | `person-row.tsx`: `PersonRow`                            |
| `shutter.tsx`: `Shutter`                             | `add-photos-button.tsx`: `AddPhotosButton`               |
| `slip.tsx`: `Slip`                                   | `dialog-card.tsx`: `DialogCard`                          |

## 2. Photo viewer and gallery

| Now                                                                     | Proposed                                                                 |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| folder `features/events/components/frame-viewer/`                       | `photo-viewer/`                                                          |
| `FrameViewer`, `FrameMenu`, `FramePager`, `FramePhoto`                  | `PhotoViewer`, `PhotoMenu`, `PhotoPager`, `ViewerPhoto`                  |
| `useFrameViewer`, `useFramePager`, `useFramePhoto`, `useFramePageStyle` | `usePhotoViewer`, `usePhotoPager`, `useViewerPhoto`, `usePhotoPageStyle` |
| `frameMenuHasActions`, `RenewFrame`                                     | `photoMenuHasActions`, `RenewPhoto`                                      |
| `lib/roll-page.ts`                                                      | `lib/event-page.ts`                                                      |
| `SheetFrame`, `sheetFrames`, `frameNumbers`, `frameSeed`                | `GalleryPhoto`, `galleryPhotos`, `photoNumbers`, `photoSeed`             |
| `RollStage`, `rollStage`                                                | `EventStage`, `eventStage`                                               |
| `RollRole`, `rollRole`                                                  | `MemberRole`, `memberRole`                                               |
| `asksAboutFrames`                                                       | `asksAboutPhotos`                                                        |
| `hooks/use-roll-gallery.ts`: `useRollGallery`                           | `use-event-gallery.ts`: `useEventGallery`                                |
| `RollSheet`, `SaveRollSheet`                                            | `EventSheet`, `SaveEventDialog`                                          |

## 3. Uploads (the tray)

| Now                                                                                                                                                                                                 | Proposed                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `lib/upload-tray.ts`, `upload-tray-session.ts`, `upload-tray-storage.ts`, `upload-tray-view.ts`                                                                                                     | `lib/upload-queue.ts`, `upload-queue-session.ts`, `upload-queue-storage.ts`, `upload-queue-view.ts` |
| `providers/upload-tray-provider.tsx`: `UploadTrayProvider`                                                                                                                                          | `upload-queue-provider.tsx`: `UploadQueueProvider`                                                  |
| `Tray`, `TrayItem`, `TrayStatus`, `TraySummary`, `TrayRetryReason`                                                                                                                                  | `UploadQueue`, `UploadItem`, `UploadStatus`, `UploadSummary`, `UploadRetryReason`                   |
| `addToTray`, `removeFromTray`, `retryTray`, `cancelTray`, `forgetTray`, `getTray`, `trayName`, `trayPendingBytes`, `summarizeTray`, `toTrayItems`, `reconcileTrayPhotos`, `retainCompletedTrayRows` | the same with `Queue` in place of `Tray` (`addToQueue`, `summarizeQueue`, …)                        |
| `getTraySession`, `openTraySession`                                                                                                                                                                 | `getQueueSession`, `openQueueSession`                                                               |
| `activateUploadTrays`, `clearUploadTrays`, `ownsUploadTrays`, `persistUploadTrays`, `restoreUploadTrays`                                                                                            | `…UploadQueues`                                                                                     |
| `useUploadTray`, `useUploadTraySession`                                                                                                                                                             | `useUploadQueue`, `useUploadQueueSession`                                                           |
| `DevelopingFrame`, `developingFrames`, `developedAmount`                                                                                                                                            | `UploadingPhoto`, `uploadingPhotos`, `uploadedAmount`                                               |
| `screens/upload-tray-screen.tsx`, `hooks/use-upload-tray-screen.ts`                                                                                                                                 | `screens/uploads-screen.tsx`, `hooks/use-uploads-screen.ts`                                         |
| `components/tray-row.tsx`: `TrayRow`                                                                                                                                                                | `upload-row.tsx`: `UploadRow`                                                                       |
| `components/roll-tray-line.tsx`: `RollTrayLine`                                                                                                                                                     | `upload-status-line.tsx`: `UploadStatusLine`                                                        |
| route `/events/[id]/tray` (`app/events/[id]/tray.tsx`)                                                                                                                                              | `/events/[id]/uploads`                                                                              |
| upload status `"developed"` (in code and in the saved queue files)                                                                                                                                  | `"uploaded"`                                                                                        |
| folder on the phone `Documents/upload-trays/`                                                                                                                                                       | `Documents/upload-queue/`                                                                           |

## 4. Invite (the envelope)

| Now                                                                                                     | Proposed                                                                                    |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `screens/envelope-screen.tsx`, `hooks/use-envelope-screen.ts`                                           | `invite-screen.tsx`, `use-invite-screen.ts`                                                 |
| `screens/join-envelope-screen.tsx`, `hooks/use-join-envelope-screen.ts`                                 | `join-invite-screen.tsx`, `use-join-invite-screen.ts`                                       |
| `components/roll-envelope.tsx`: `RollEnvelope`                                                          | `event-invite.tsx`: `EventInvite`                                                           |
| `lib/envelope.ts`                                                                                       | `lib/invite-status.ts` (`lib/invite.ts` already exists)                                     |
| `envelopeState`, `EnvelopeState`, `envelopeCount`, `envelopeUrl`, `envelopeAccessLevel`, `EnvelopeKind` | `inviteState`, `InviteState`, `inviteCount`, `inviteUrl`, `inviteAccessLevel`, `InviteKind` |
| route `/events/[id]/envelope`                                                                           | `/events/[id]/invite`                                                                       |
| `locales/en/envelope.json` (the `envelope` namespace)                                                   | `invite.json` (`invite`)                                                                    |

## 5. Events: create, end early, delete, leave

| Now                                                                                                            | Proposed                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `screens/new-roll-screen.tsx`, `hooks/use-new-roll-screen.ts`, `use-new-roll-form.ts`, `use-new-roll-cover.ts` | `new-event-screen.tsx`, `use-new-event-screen.ts`, `use-new-event-form.ts`, `use-new-event-cover.ts`                     |
| `useSetNewRollCoverMutation`, `NewRollValues`, `NewRollStatus`, `defaultRollDate`, `RollDay`                   | `useSetNewEventCoverMutation`, `NewEventValues`, `NewEventStatus`, `defaultEventDate`, `EventDay`                        |
| `lib/new-roll.ts`                                                                                              | `lib/new-event.ts`                                                                                                       |
| `screens/cut-roll-screen.tsx`, `hooks/use-cut-roll-screen.ts`                                                  | `end-early-screen.tsx`, `use-end-early-screen.ts`                                                                        |
| route `/events/[id]/cut`                                                                                       | `/events/[id]/end-early`                                                                                                 |
| `screens/cant-delete-roll-screen.tsx`, `hooks/use-cant-delete-roll-screen.ts`                                  | `cant-delete-event-screen.tsx`, `use-cant-delete-event-screen.ts`                                                        |
| `hooks/use-delete-roll.ts`: `useDeleteRoll`                                                                    | `use-delete-event.ts`: `useDeleteEvent`                                                                                  |
| `lib/leave-roll.ts`, `lib/left-roll.ts`: `LeftRoll`, `takeLeftRoll`, `handOverLeftRoll`                        | `leave-event.ts`, `left-event.ts`: `LeftEvent`, `takeLeftEvent`, `handOverLeftEvent`                                     |
| `lib/roll-visits.ts`, saved key `roll-visit.{user}.{event}`                                                    | `event-visits.ts`, saved key `event-visit.{user}.{event}`                                                                |
| `lib/rolls.ts`                                                                                                 | `lib/events.ts`                                                                                                          |
| `GroupedRolls`, `groupRolls`, `RollPhoto`, `toRollPhotos`                                                      | `GroupedEvents`, `groupEvents`, `EventPhoto`, `toEventPhotos`                                                            |
| `ROLL_FRAMES`, `rollFrameCount`, `rollDay`, `RollTime`, `rollTime`, `isRollLastDay`, `rollIdOf`                | `PREVIEW_PHOTOS`, `eventPhotoCount`, `eventDay`, `EventTime`, `eventTime`, `isEventLastDay`, `eventIdOf`                 |
| `useRefreshRollAfterUpload`                                                                                    | `useRefreshEventAfterUpload`                                                                                             |
| `RollMenu`, `RollFooter` (`RollFooterProps`), `RollNotice`, `RollOpened`, `RollPeopleList`                     | `EventMenu`, `EventFooter`, `EventNotice`, `EventOpened`, `EventPeopleList`                                              |
| `RollCover` (cover, name and edge line at the top of the event)                                                | `EventHeader`                                                                                                            |
| `RollLabel` (name and cover on the new-event screen)                                                           | `EventTitleCard`                                                                                                         |
| `RollBand` (storage, time left and people under the name)                                                      | `EventStatsBar`                                                                                                          |
| `CoverPrint`                                                                                                   | `CoverPicker`                                                                                                            |
| `FilmChoice`                                                                                                   | `DurationChoice`                                                                                                         |
| `RollsInUse`, `useRollsInUse` (plan limit reached)                                                             | `EventLimitReached`, `useEventLimit`                                                                                     |
| `DeleteRollSlip`, `LeaveRollSlip`, `RemovePersonSlip`, `NeedOrganizerSlip`, `PasteLinkSlip`, `BlockSlip`       | `DeleteEventDialog`, `LeaveEventDialog`, `RemovePersonDialog`, `NeedOrganizerDialog`, `PasteInviteDialog`, `BlockDialog` |
| `WhenSlip`, `WhenSlipDay`, `WhenSlipMonth`, `WhenSlipTime`                                                     | `DatePickerCard`, `DatePickerDay`, `DatePickerMonth`, `DatePickerTime`                                                   |

Each file is renamed to match its component, for example `roll-menu.tsx` to `event-menu.tsx` and `delete-roll-slip.tsx` to `delete-event-dialog.tsx`.

## 6. Profile

| Now                                                | Proposed                                  |
| -------------------------------------------------- | ----------------------------------------- |
| `hooks/use-lab-card.ts`: `useLabCard`              | `use-profile-card.ts`: `useProfileCard`   |
| `components/signature-frame.tsx`: `SignatureFrame` | `signature-sample.tsx`: `SignatureSample` |
| `RollFate` (in `use-delete-account-screen.ts`)     | `EventOutcome`                            |

## 7. Test IDs and Maestro

| Now                                                                                                          | Proposed                                                                                                           |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `contact-frame-photo`, `contact-frame-placeholder`                                                           | `photo-tile-photo`, `photo-tile-placeholder`                                                                       |
| `viewer-film-strip` (the thumbnail row in the photo viewer, not `FilmStrip`)                                 | `viewer-thumbnails`                                                                                                |
| `roll-frame`, `roll-frame-developing`, `frame-developing`, `frame-crossed`, `frame-upload-error`             | `gallery-photo`, `gallery-photo-uploading`, `photo-uploading`, `photo-crossed`, `photo-upload-error`               |
| `frame-viewer-dialog`, `frame-viewer-pager`, `frame-viewer-status`, `frame-menu-dialog`                      | `photo-viewer-dialog`, `photo-viewer-pager`, `photo-viewer-status`, `photo-menu-dialog`                            |
| `roll-menu`, `roll-menu-button`, `roll-menu-cut`, `roll-menu-delete`                                         | `event-menu`, `event-menu-button`, `event-menu-end-early`, `event-menu-delete`                                     |
| `roll-band`, `roll-cover-image`, `roll-people`, `roll-sheet`, `roll-dialog`, `roll-add-photos`               | `event-stats`, `event-cover-image`, `event-people`, `event-gallery`, `event-dialog`, `event-add-photos`            |
| `roll-opened`, `roll-opened-action`, `roll-opened-back`                                                      | `event-opened`, `event-opened-action`, `event-opened-back`                                                         |
| `cut-roll-confirm`, `delete-roll-confirm`, `delete-roll-dialog`, `save-roll-dialog`                          | `end-early-confirm`, `delete-event-confirm`, `delete-event-dialog`, `save-event-dialog`                            |
| `home-new-roll`, `new-roll-name`, `new-roll-when`, `new-roll-load`, `new-roll-loading`, `new-roll-full-back` | `home-new-event`, `new-event-name`, `new-event-when`, `new-event-load`, `new-event-loading`, `new-event-full-back` |
| `envelope-close`, `envelope-loading`, `envelope-note`                                                        | `invite-close`, `invite-loading`, `invite-note`                                                                    |
| `tray-row-photo`, `tray-needs-attention`                                                                     | `upload-row-photo`, `uploads-need-attention`                                                                       |
| `lab-card-photo`                                                                                             | `profile-card-photo`                                                                                               |
| `when-slip-blank`, `when-slip-months`, `when-slip-set`, `when-slip-times`                                    | `date-picker-blank`, `date-picker-months`, `date-picker-set`, `date-picker-times`                                  |
| `.maestro/flows/roll-upload.yaml`, `helpers/delete-roll.yaml`, `helpers/delete-smoke-rolls.yaml`             | `event-upload.yaml`, `delete-event.yaml`, `delete-smoke-events.yaml`                                               |

Mobile docs that name any of these files (`photo-gallery.md`, `photo-uploads.md`, `testing.md`, `e2e.md`, the QA suite) are updated in the same change.

## Not renamed

- `lib/api/envelope.ts` (`ApiEnvelope`, `unwrapEnvelope`): here "envelope" is the API's `{ data, meta }` response wrapper, a common software term.
- `bottom-sheet/`, `gallery-filters-sheet`, `home-events-filters-sheet`, `events-list-filters-sheet`: "sheet" is the UI term for a bottom sheet. Confirm bodies such as `gallery-delete-dialog` and `SaveEventDialog` stay body-only; the screen mounts `BottomSheet`.
- The API and `mobile/lib/api/generated`: they already say event and photo.

## Decisions

1. **Drawing pieces: keep their names for now.** After the strip removal, `GreasePencil` (and `grease-pencil-paths.ts`), `FilmGrain`, `EdgePrint`/`EdgeValue` and `lab-paper.tsx` (`Paper`, `PaperHead`, `PaperBox`, `PaperField`, `PaperButton`) still draw film things. For each: remove it like the strip, keep its name because it says what it draws, or rename it (`PencilMark`, `GrainOverlay`, `MonoLabel`/`MonoValue`, `paper-card.tsx`). The rename PRs keep them as they are; removing one later is its own PR. `EdgePrint` is in about 55 files.

   The same question goes for pieces that still look like film, even though their rename is listed above: `FrameCounter`, `FilmBox`/`FilmChoice`, `Shutter`, `LabEnvelope`, `LabTicket`, `CoverPrint`, `RollBand`, `SignatureFrame`, `WhenSlip`, and the film rebate strip behind `viewer-film-strip` (EV-258 replaces it). They are all still on screen, so the rename PRs rename them. If the album design drops one later, it is deleted under its new name.

2. **Copy: unchanged.** About 45 strings in `locales/en` still say envelope, developing, developed, tray or lab card; #354 kept them on purpose. Copy stays with `docs/voice.md`; only code names change here.
3. **Design tokens: unchanged.** `frameEmpty`/`bg-frame-empty`, `rounded-frame`, `text-frame-label`, `bg-sheet`, `sprocket`, `film` in `theme/tokens.ts`. They stay with the design system for now.

## How it would ship

1. **Renames:** stacked PRs on top of this doc, one per section above (1 to 7), each a pure rename that passes CI on its own, so a reviewer can read each diff as "same code, new names." They skip the [Remove first](#remove-first) files.
2. **Removal:** Barbod deletes the [Remove first](#remove-first) group in his own PR. It changes how some screens look, so it is reviewed as UI, not as a rename.

Open PRs touching these files (#307, #352) will need a rebase.
