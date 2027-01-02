# Looking and saving (chapter 09)

The event screen composes the contact sheet, selection controls and viewer.
Each part of the page takes only what it shows (`EventPageHeader`,
`EventPageFooter`, `EventDialog`, `GalleryFilter`), so a change renders that
part and not the rest. That holds while React Compiler covers the hooks behind
the page. It skips a whole hook that has `try…finally` in it, or a condition
inside a `try`; end a job with `.finally()` on its promise instead.
`useAddPhotos` picks photos and queues them, and `useEventGallery` owns photo
actions. `api/gallery.ts` owns the paged contact
sheet and the bulk read; `api/save-event-photos.ts` owns downloads, saving to
Photos and the files handed to the share sheet; `useRenewEventPhoto` and
`useDeletePhotosMutation` renew one frame's links and delete frames.
Viewer presentation and original-loading state live in colocated component
hooks under `components/photo-viewer/`.

The page opens from what the app already has. Home's copy of the event
(`useListedEvent`) draws the cover, name, band and controls at once, for the
caller's own role, while the event, its people and its photos are asked for
together. Empty tiles hold the photos' place, so nothing moves when they land.
Home's copy also stays when the event can't be reached, with the reason where
the photos would be; a 403 or 404 replaces it with "You can't open this event". Only an
event Home doesn't list waits behind a spinner, which has a Back button.

A reload that fails behind photos already on screen takes nothing away: the
open photo, a selection and a save or share under way go on. Only a 403 or 404,
for the event or for its photos, ends them, also when Save all or Select all
gets it while reading the list. That refusal is remembered
(`api/refusals.ts`) until the API answers with the event or the photos again,
since React Query keeps only the last error and the data from before it. A
refused event also leaves Home's list, so Home's copy can't stand in for it.

Applying a filter keeps the last photos on screen, with a spinner in place of
the count, until the new ones arrive. Nothing can be opened or selected until
then, since a photo may be about to go. Offline it says there is no connection
instead. A filter that fails to load says so, with Try again and Clear filters
and no count; "No matching photos" is only for a filter that was answered. The refresh spinner follows a pull only (`usePullRefresh`): reloads
after an upload, a deletion or a return to the app are silent.

When the next page of photos doesn't load, the grid says so under the photos,
and Try again asks for that page. While it asks, the message stays and its
button shows the spinner, so the photos above don't move. Only that button asks
again after a failure:
the list reaches its end anew each time the footer changes size, so asking then
would never stop. Offline, the footer says that more photos load once the phone
is back, and they do.

The contact sheet fetches 60 photos first, then 100 at a time, a screen
before the scroll reaches the end. Select all and Save all deliberately
enumerate the whole visible collection; if a later page fails, they keep the
previous selection and show an error instead of silently acting on an
incomplete roll. Counts in the event header use the server's visible photo
count.

The grid stays still (`gallery-grid.tsx`). These rules keep it so; each has a
test that counts the tiles drawn or built:

- The list works in blocks of twelve photos, known by place, with each photo
  known by its own id. A photo that arrives or goes builds only itself and one
  photo per block anew. `numColumns` would rebuild every line below it.
- Reading the list again keeps the photos already held, links included, while
  a link has at least ten of its fifteen minutes left (`keepHeldPhotos`).
  Nothing renders when nothing changed. A page records when its oldest link
  was signed, so a download knows whether to renew it.
- A picture keeps the link it loaded with (`RetryingPhoto`). A new link to the
  same image would load it again and make it blink; only a retry takes it.
  Covers and avatars do the same (`useHeldLink`).
- Numbers count down from all the photos there are, not from those loaded, and
  hold while a reload's photos and the new count arrive apart.
- A tile is memoized on what it draws, and the handlers it gets never change.

Nine screens of photos stay mounted. Pictures come from the memory cache when
a tile is built again, and fade in only the first time they are shown. On an
iPhone that cache has a limit (`limitImageCaches` in `lib/image-cache.ts`); what
goes is read from the disk cache, never downloaded again.

The disk cache has a limit too. A picture that had to go is downloaded again
when it is next shown, and can't be shown offline.

- **iPhone: 500 MB.** It is checked when the app goes to the background or is
  closed: pictures unused for seven days go, and if the rest is over 500 MB,
  the ones unused for longest go until less than 250 MB is left. While someone
  is using the app it can be over the limit.
- **Android: 250 MB,** expo-image's own limit, which it has no setting for. As
  soon as it is over, the pictures unused for longest go. There is no limit in
  days.
- **A phone low on space.** Neither limit looks at the space that is free. Both
  systems may delete this cache themselves, since it is in the app's cache
  folder; the pictures then load again.

Opening a photo requests its screen-sized copy (below). Swiping, the thumbnail strip, and the header’s screen-reader adjustment
actions move the same viewer. The strip and grid use stable thumbnail cache
keys. Attribution comes from the participant list, with a fallback for a
departed/deleted uploader.

The viewer's pager (`photo-viewer/use-photo-pager.ts`) runs on the UI thread
with Gesture Handler and Reanimated. Frames sit on one strip with a 16pt gap;
the current frame follows the finger 1:1 and neighbours slide in from the
edges. Release settles with a spring: a flick moves one frame even after a
short drag, a slow drag moves on past halfway, and the first and last frames
rubber-band. The current index is derived from the strip's offset, so
attribution and the film strip change as the swipe passes halfway. A strip
tap or a screen-reader step glides there from the adjacent frame. The geometry
(snap target, rubber band, window, zoom limits) is pure and unit-tested in
`photo-viewer/paging.ts`.

Only the current frame and two on each side are mounted, so a 1,000-frame roll
renders five pages. The current frame and one on each side load their photo;
the outer two show thumbnails. Every page keeps its thumbnail mounted under
the photo, which fades in over it, so a frame is never blank while its
photo loads, reloads or renews. `expo-image` prefetching keys its cache by
URL and our signed URLs change on every read, so neighbours preload by
mounting with the stable cache keys instead. A page keeps the URLs it started
loading with; a gallery refetch (for example, after the Photos permission
prompt) does not reload an open photo. Only a new attempt, after a renewal
or a neighbour's failure, takes new URLs.

What a page loads is the photo's screen-sized copy (`displayUrl`, at most
2,048 px on its long edge), about a fifth of the original's size. The original
is for zooming, saving and sharing:

- **No copy.** The API can send a null link, for a photo that never gets a
  copy. One job writes the thumbnail and the copy, so such a photo isn't
  asked for its thumbnail (`thumbnailUri()` in `lib/photo-preview.ts`) and opens
  its original straight away. Any other missing copy costs one failed
  request, then the original takes over, once the photo is the open one. The
  copy isn't asked for again this session, unless the photo is under ten
  minutes old: then its copy may still be on its way, and the next visit asks
  again.
- **A bad network.** Only an answer of 403 or 404 means that a copy is missing
  (`lib/missing-picture.ts`). After any other failure the open photo renews its
  links and asks for the copy once more, then offers Try again. The original is
  several times the copy's size, so it never stands in for a slow one. A tile
  keeps to the same rule: it asks for its thumbnail again, ever more slowly up
  to once a minute (`retrying-photo.tsx`). A 403 on a tile's link that has
  expired doesn't count either: the tile waits the same way for a new link.
  When the phone reconnects, waiting tiles ask at once, and so do those that
  gave up because of the network.
- **A late thumbnail.** A new photo's tile asks for its thumbnail at 0, 1.5,
  4.5 and 9.5 s, with the frame empty (the uploader sees their own file).
  Then it shows the original and keeps asking for the thumbnail, out of
  sight, at about 20, 40, 70 and 130 s; the thumbnail takes the original's
  place once it loads. Only after that does the session give up on it
  (`retrying-photo.tsx`). A photo over ten minutes old is asked for once
  more, then shows its original. A tile left empty, with its original given up
  on too, is asked for again when someone pulls to refresh.
- **Zooming in** past 1.2× shows the original of the current frame, faded in
  over the copy (`use-zoomed-original.ts`). It is fetched at the zoom and not
  before, on Wi-Fi too: it is several megabytes, and swiping through photos
  shouldn't download them all. Until it arrives the zoom shows all the copy's
  pixels, so the copy isn't shrunk to the screen (`allowDownscaling`). It sits inside the page that
  carries the zoom, in exactly the copy's place, and the copy stays mounted
  under it, so nothing moves, blinks or loses its place. It goes when another
  frame becomes current; its download stays in the cache. If it can't be had,
  its link is renewed once, and after that the copy simply stays; only zooming
  out and in again tries once more.
- **Its size on screen.** `expo-image` shrinks a picture to the size of its
  view, so an original drawn at the screen's size is no sharper than its copy
  when zoomed. The zoomed original is laid out two or three times larger and
  scaled back down (`zoomedSize` in `paging.ts`) with `scaleX` and `scaleY`,
  never `scale`: that scales depth as well, and inside the page's own zoom iOS
  then draws the photo at a fraction of its size and stretches it, so it looks
  worse than the copy. Tests can't see this; look at a zoomed photo on an iPhone
  or its simulator after changing how it is laid out. Don't turn
  `allowDownscaling` off for an original instead: Android can't draw a bitmap over 100 MB,
  which a 50-megapixel photo is.

Pinch and double tap zoom the current frame; paging is off until it is back
at 1×. Dragging the photo down shrinks it and fades the chrome, then closes
the viewer through the normal close path; a short drag springs back. A zoomed
photo stops at its own edges, not the screen's, and stays centred in a
direction where it is smaller than the screen. Its shape comes from the image
once it has loaded (`onPhotoAspect`); until then the screen's edges count. Reduce
Motion uses a stiff spring with no overshoot and shorter fades. Save progress,
results and "Retry N unsaved" sit over the bottom of the photo rather than
resizing it.

A suspended/closed gallery or revoked access closes the viewer. Leaving the
roll keeps its frames on screen until Home replaces it; only actions stop. An
original that fails or stalls exposes Retry, which renews its URL through the
single photo endpoint and writes it into the contact sheet's cache before
reloading it.

### Holding a photo

Holding a photo for 0.4 seconds lifts it out of the grid, whole, over the
blurred page, with its options right under it (`components/hold-preview/`). It
stays when the finger lets go. A tap on the photo opens it in the viewer; a tap
beside it, a pull down or Android's Back puts it back. While photos are being
selected, a hold selects, as a tap does.

- **The hold is the tile's own long press**, so scrolling, swiping back and a
  tap always win. That finger still belongs to the tile when it lets go, so it
  can't press an option; the page can't scroll under it either.
- **Options come from one list** (`lib/photo-options.ts`), the one behind More on
  the open photo and the tile's screen reader actions, so nobody needs the hold.
  A cancelled report goes back to the grid, where it was chosen.
- **One thing is chosen, once.** An option runs when the photo is back in its
  place, since a sheet or screen may open. Until then the preview catches every
  touch, so a second tap can't open the photo behind it.
- **Nothing in the grid renders.** The tile gives way, and empties its place,
  through animated values. The lift moves transforms only, so no picture is
  laid out or decoded again. The grid's picture shows at once, in the shape
  remembered from when it loaded, and the screen-sized copy fades in over it.
  The original isn't loaded for this.
- **What is behind it.** On an iPhone the page is blurred, and the tint of the
  blur also dims it, to 45%. On Android, and with an iPhone's Reduce
  Transparency, it is dimmed by 70% instead: `expo-blur` can only blur Android's
  page inside a view of its own, which crashes when its blur is set up with 0,
  and nobody has tried that on a phone. With Reduce Motion the photo fades in at
  its place.
- **Where it goes** is worked out in `lib/hold-preview.ts`: at most half the
  screen high, near its place in the grid, and moved only as far as its options
  need. Large text takes room from the photo; options that still don't fit
  scroll, and fade at the bottom while there are more.

`expo-blur` is a native module, so it needs a new build of the app.

### Selecting

Select beside Filter, Select on a held photo, or a photo's Select accessibility action starts selection in place: the cover, event details and contact
sheet keep their layout and scroll position while the top and bottom controls
switch to selection actions. The people link is inactive during selection.
Select shows for everyone who sees photos, since each of them can be saved and
shared; it is off while a filter's photos load or a save runs. Select and Filter
are icons, so they stay beside the title when text is larger. While a filter is
on, the funnel is filled and says "On": without a word, photos would seem to be
missing. People read "selected", never "marked".
Saving, sharing and deleting end it the same way (`unmark()` in
`use-event-gallery.ts`): a photo is deselected when the action is done with
it, and selection ends with the last one. What didn't save, what the server
wouldn't delete, and everything when the share sheet is closed without picking
an app stays selected, to try again. Cancel always ends it.
Every photo in the grid offers a screen reader what the open photo does: Save,
Share, Select, Report, Block and Delete, as far as they are allowed. The rules
and the words are the same list as More on the open photo (`lib/photo-options.ts`).
Each photo gets its own handwritten pencil ring, seeded from its id: the seed
varies the starting point, direction, lean, contour and overlap, and the same
photo draws the same ring each time it's selected or scrolled back into view.
The shared ring generator fits the entire stroke inside its bounds, including
wide text rings. Geometry tests exercise 10,000 variants across eight sizes.
Guests can delete only their own selected photos; hosts can delete any.
In an event under review a host, too, can delete only their own. The photo behind a delete question is always the
one it deletes: opening another photo ends the question. If deleting isn't allowed any
more when it is answered, nothing is deleted and a notice says why. Confirmation
names the number that will actually be removed for everyone. The photos leave
the page, its counts and the selection at the tap. The server is then asked
for each of them through the existing endpoint, four at a time, and the event
is read again once at the end. A photo the server refuses comes back in its
place, selected again unless the filter changed in between, with a notice; one
that was already gone counts as deleted. `api/photo-deletes.ts` keeps the photos on their way out beside the
lists they are in, so reading a list again in between can't bring one back,
and deleting goes on when the page closes. Each photo leaves the counts the
moment the server answers for it, so an event read again in between isn't
counted down for it twice. A refusal that comes after the page closed is
held, and the event page says so in its notice the next time it opens.
Offline they all come back at once. Optional batch deletion is EV-174.

Save all excludes the caller's own photos by default. Where saving needs a
permission, Save asks for one that only adds photos, and a refusal is an alert
that offers Open Settings.
Downloads use the listed link while it is under 10 minutes old (links live 15), renew it through the single-photo endpoint when it is
older, and try once more with a renewed link when a fresh-looking one is
refused; there is no extra read per photo. Each download owns a unique
temporary file with its original media extension. Photos receives that file
through `Asset.create`; success and failure both reclaim temporary files.
Progress counts attempted photos and can be stopped; result copy reports the
successful count. A save of several frames remembers what it saved: "Retry N
unsaved", or Save all again, saves only the rest, and the row can be
dismissed. The row leaves out photos that are still selected: Save does the same
for them. Saving one frame from the viewer takes it off that list but never
clears the rest. A frame that answers 404 was deleted: it leaves the list and
the contact sheet instead of failing on every retry.

On Android the app asks for the camera. On Android 10 and older it also asks for
storage when it saves, and on Android 9 and older when it takes a photo, because
the camera won't open without it. Saving on Android 11 and later needs no
permission. It never reads the library: the system's own picker hands over the
photos someone chooses. On an iPhone it asks only to add to Photos, when saving.
Expo's plugins add the microphone, the media reads and the photo location by
themselves, so `android.blockedPermissions` in `app.json` takes them out of the
built app. A feature that needs one has to remove it from that list.
The list also takes out drawing over other apps, which a debug build declares
again for React Native's own tools. On an iPhone the libraries bring texts for
the microphone and Face ID, which the app never asks for; `app.json` replaces
both with our own words. `app-declarations.test.ts` fails when a config plugin
adds a permission or a text of its own. It doesn't read the libraries' own
Android manifests, which add more to the built app: `expo-notifications` adds
`POST_NOTIFICATIONS` and `RECEIVE_BOOT_COMPLETED`.

Sharing uses `react-native-share` with local files, for both one photo and a
selection. It never shares signed storage URLs and does not require library
access. Android's receiving app can read the files after `Share.open`
resolves, so they stay in the cache until the next share starts, the account
leaves the phone or the app starts signed out (`lib/shared-files.ts`). Progress
shows done/total and can be stopped; a stopped or partly failed download
opens no incomplete share sheet and removes its files at once. Photos deleted
meanwhile are left out, the rest are shared, and a notice says so. Rebuild the
native app after installing this dependency; Expo Go cannot load it. It needs
no config plugin: autolinking adds the native module and its Android file
provider, and the plugin only adds app-specific URL schemes and queries.

A synchronous operation lock covers permission prompts, preparation, saves
and shares. Leaving the screen, changing account or losing gallery
visibility cancels pending work before any subsequent library write or share.
Save/export progress is foreground session state, not a durable background
queue: keep the roll open. Durable download resumption and the proposed bulk
URL endpoint remain EV-74. Uploads retain their independent durable tray.

Chapter 10 report/block entry points and forms remain part of EV-133. They
are not rendered as inactive actions in this chapter. The latest design
reference is the chapter 09 flow in the linked Everglow design artifact.

The chapter 09 viewer uses a compact mono name and 24-hour timestamp without an
avatar, a five-frame thumbnail strip, and Save / Share / More text actions.
More reads Report, Block, Delete. On your own photo it would hold only Delete,
so Delete stands in its place; it asks first, like the row does.
That strip scrolls the whole gallery and each frame is a control. Landscape
originals stay uncropped with letterboxing. The frame menu uses a thumbnail
summary and trailing action icons; its delete label distinguishes the caller’s
own frame from an organizer removing somebody else’s. Visible frame numbers
remain omitted.

When the current frame's photo fails (its original, once a copy has given way
to it), its signed URL is renewed automatically once while the loading indicator and thumbnail stay visible, and
the links the renewal returns load without waiting for the contact sheet to
re-render, starting from the copy again. Cached gallery URLs can expire before a photo is opened even when
its thumbnail is still cached. A second failure, failed renewal, or 30 seconds
without a byte arriving offers explicit retry; each progress event restarts
that timer, so a slow download carries on. Only the current frame shows
loading, failure or Try again, and only it has a stall timer: a neighbour
loading its photo has no deadline until it becomes current, and a
neighbour whose photo fails waits, then renews once it is current, since
renewal always targets the open frame. Each visit to a frame gets its own
automatic renewal. Cache keys stay stable across renewal.

A failed photo keeps its thumbnail in view, with one line along its top: what
went wrong, or No connection, and Try again. Each time the phone's network
comes back it also tries once by itself; if that fails too, it waits for the
next time or for Try again. A photo that isn't open then waits until it is.

On iOS, ordinary viewer dismissal keeps the selected photo, attribution and
filmstrip intact until the native fade finishes. Revoked access still clears
the viewer immediately. Changing photos or closing the viewer clears its menu
and any deferred menu action, so the next photo starts with fresh controls.

### When an event's photos are gone

When an event closes, its pictures leave the phone too, a few seconds after the
app learns it: thumbnails, screen-sized copies and originals. The same goes for
a suspended event, and for one the API refuses with a 403 or 404. An event that
ended early keeps its photos until its closing time, and one under review keeps
them. Covers, profile pictures and other events' pictures stay.

- **How it knows.** `expo-image` can't say which event a picture belongs to, so
  `api/watch-cached-photos.ts` keeps a record in the app's cache folder: per
  event, the closing time and the photo ids. It fills from the answers the app
  gets anyway, and the last answer wins. It goes with the pictures at sign-out
  and when the app starts with nobody signed in (`clearImageCaches`).
- **Without an answer**, the phone's clock says when an event is past its closing
  time: a few seconds after the app starts, and when someone comes back to it.
  It is the rule of the event's page (`clockSays`): a phone's clock may be ahead,
  so an answer from after that time that the event is still open counts for five
  minutes. Such an answer also stops a deletion that hasn't run yet.
- **Its page doesn't bring them back.** The photo list leaves the app's memory,
  and the page takes "closed" over from Home's list. The page also asks once
  more, because the list may be the older answer.
- **How it deletes.** `expo-image` can find a cached file but not delete it, so
  the file is deleted directly. Both phones' image libraries treat a missing
  file as not cached. Neither can drop one picture from memory, so the memory
  cache is emptied once afterwards; what is on screen stays.
- **A picture kept under another cache key** has to be added to `keysOf`. An
  iPhone keeps a blurred picture under a key of its own (`blurredCacheKey`); its
  radius belongs in `REPORT_BLUR`.

Not covered on purpose. The image cache's normal limits remove these files:

- The picture of a single photo that was deleted or hidden goes with its event,
  not before. It shows as long as a list on this phone has the photo.
- An event someone left goes at its closing time, unless the API refuses it
  first. A list without it may be an older one, from before they joined.
- An app that stays open offline past the closing time cleans up when someone
  next comes back to it.
- Photos listed in the last second before the app is killed aren't in the record.
- A download that ends after the clean-up leaves its file.

### Opened without a network

An event the person has opened before shows its photos from the phone, also after
the app was closed. The pictures come from the image cache, which has them by
photo id. `lib/saved-photo-lists.ts` keeps the list of them beside it, in the
app's cache folder: a file for each event, read only when that event opens.

- **What it keeps.** Whose it is, when the API last answered with it, when the
  event closes, and each photo's id, when and by whom (an id) it was added, its type and whether it has
  copies. No links, no names, nothing about reports. While the list of people is
  missing, a photo shows its time without a name; "Unknown photographer" is for
  someone that list doesn't have. A photo from the list has a
  stand-in link (`lib/saved-link.ts`) that never leaves the phone. A picture that
  isn't cached shows as an empty tile and waits for the API's answer, without
  counting as a failed load.
- **How much.** The pages that were loaded when the event was last open, up to the
  newest 560 photos. With a network only the first page shows until the API
  answers, so that one request brings it up to date. If nothing answers, as on a Wi-Fi
  without internet, the rest comes in once that request has given up, and the page still
  says that it couldn't refresh.
- **When it is written.** A second after the API answers with the event's
  unfiltered list, or as soon as the app goes to the background. Not while a change to
  photos waits for its answer: a list read meanwhile may still have what it takes out.
- **When it goes.** Whenever it may be wrong. It is never edited: the file is
  deleted, and the next full list that is asked for after that writes it again. An
  answer that was already on its way doesn't. That is one function,
  `listsMayBeWrong` in `api/watch-cached-photos.ts`, for one event or for all.
- **What makes it wrong.** Every request that changes something, whichever screen
  sends it: the API client tells of each one when it is sent and when it is over,
  also without an answer (`lib/api/changes.ts`). `lib/list-changes.ts` names the few
  that leave the photos as they are, such as adding photos or changing a cover. A
  request it doesn't name drops the event's list, or all of them when it doesn't say
  which event. So deleting or reporting a photo, blocking, removing someone and
  leaving are covered, and so is an action added later. A list also goes with the
  event's pictures, for the reasons above, when the person's role or the closing time
  changes, when Home doesn't list the event any more, and when the API says the
  account is suspended. At sign-out and when a login ends it goes with everything
  else (`clearImageCaches`). It opens only for the account it was saved for.
- **What others do** shows with the next answer: a photo that somebody else deleted,
  or that was hidden, stays in the saved list until the event's photos are read again.
- **How long it lasts.** `SAVED_LIST_LIFETIME_MS` after the API last answered with
  it, by the phone's clock, and not past the event's closing time, which is checked
  when the file is read. A clock set back to before that answer ends it too. Then the
  event says there is no connection. A page that stays open keeps what it shows
  until the closing time.
