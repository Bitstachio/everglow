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
the photos would be; a 403 or 404 replaces it with the error state. Only an
event Home doesn't list waits behind a spinner, which has a Back button.

Applying a filter keeps the last photos on screen, with a spinner in place of
the count, until the new ones arrive. Nothing can be opened or marked until
then, since a photo may be about to go. Offline it says there is no connection
instead. A filter that fails to load says so, with Try again and Clear filters
and no count; "No matching photos" is only for a filter that was answered. The refresh spinner follows a pull only (`usePullRefresh`): reloads
after an upload, a deletion or a return to the app are silent.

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
a tile is built again, and fade in only the first time they are shown.

Opening a photo requests its original. Swiping, the thumbnail strip, and the header’s screen-reader adjustment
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
renders five pages. The current frame and one on each side load originals;
the outer two show thumbnails. Every page keeps its thumbnail mounted under
the original, which fades in over it, so a frame is never blank while its
original loads, reloads or renews. `expo-image` prefetching keys its cache by
URL and our signed URLs change on every read, so neighbours preload by
mounting with the stable cache keys instead. A page keeps the URLs it started
loading with; a gallery refetch (for example, after the Photos permission
prompt) does not reload an open original. Only a new attempt, after a renewal
or a neighbour's failure, takes new URLs.

Pinch and double tap zoom the current frame; paging is off until it is back
at 1×. Dragging the photo down shrinks it and fades the chrome, then closes
the viewer through the normal close path; a short drag springs back. Reduce
Motion uses a stiff spring with no overshoot and shorter fades. Save progress,
results and "Retry N unsaved" sit over the bottom of the photo rather than
resizing it.

A suspended/closed gallery or revoked access closes the viewer. Leaving the
roll keeps its frames on screen until Home replaces it; only actions stop. An
original that fails or stalls exposes Retry, which renews its URL through the
single photo endpoint and writes it into the contact sheet's cache before
reloading it.

Long-press, or the frame's Mark accessibility action, starts selection in place: the cover, event details and contact
sheet keep their layout and scroll position while the top and bottom controls
switch to selection actions. The people link is inactive during selection.
Saving, sharing and deleting end it the same way (`unmark()` in
`use-event-gallery.ts`): a photo loses its mark when the action is done with
it, and selection ends with the last mark. What didn't save, what the server
wouldn't delete, and everything when the share sheet is closed without picking
an app stays marked, to try again. Cancel always ends it.
Each photo gets its own handwritten pencil ring, seeded from its id: the seed
varies the starting point, direction, lean, contour and overlap, and the same
photo draws the same ring each time it's marked or scrolled back into view.
The shared ring generator fits the entire stroke inside its bounds, including
wide text rings. Geometry tests exercise 10,000 variants across eight sizes.
Guests can delete only their own selected photos; hosts can delete any.
Under-review rolls cannot delete. Confirmation
names the number that will actually be removed for everyone. The photos leave
the page, its counts and the selection at the tap. The server is then asked
for each of them through the existing endpoint, four at a time, and the event
is read again once at the end. A photo the server refuses comes back in its
place, marked again unless the filter changed in between, with a notice; one
that was already gone counts as deleted. `api/photo-deletes.ts` keeps the photos on their way out beside the
lists they are in, so reading a list again in between can't bring one back,
and deleting goes on when the page closes. Each photo leaves the counts the
moment the server answers for it, so an event read again in between isn't
counted down for it twice. A refusal that comes after the page closed is
held, and the event page says so in its notice the next time it opens.
Offline they all come back at once. Optional batch deletion is EV-174.

Save all excludes the caller's own photos by default. Save requests add-only
Photos permission. Downloads use the listed link while it is under 10 minutes
old (links live 15), renew it through the single-photo endpoint when it is
older, and try once more with a renewed link when a fresh-looking one is
refused; there is no extra read per photo. Each download owns a unique
temporary file with its original media extension. Photos receives that file
through `Asset.create`; success and failure both reclaim temporary files.
Progress counts attempted photos and can be stopped; result copy reports the
successful count. A save of several frames remembers what it saved: "Retry N
unsaved", or Save all again, saves only the rest, and the row can be
dismissed. The row leaves out photos that are still marked: Save does the same
for them. Saving one frame from the viewer takes it off that list but never
clears the rest. A frame that answers 404 was deleted: it leaves the list and
the contact sheet instead of failing on every retry.

On Android the app asks for the camera, and on Android 12 and older for writing
to storage. It never reads the library: the system's own picker hands over the
photos someone chooses, and saving on Android 13 and later needs no permission.
Expo's plugins add the microphone, the media reads and the photo location by
themselves, so `android.blockedPermissions` in `app.json` takes them out of the
built app. A feature that needs one has to remove it from that list.

Sharing uses `react-native-share` with local files, for both one photo and a
selection. It never shares signed storage URLs and does not require library
access. Android's receiving app can read the files after `Share.open`
resolves, so they stay in the cache until the next share starts. Progress
shows done/total and can be stopped; a stopped or partly failed download
opens no incomplete share sheet and removes its files at once. Rebuild the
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
That strip scrolls the whole gallery and each frame is a control. Landscape
originals stay uncropped with letterboxing. The frame menu uses a thumbnail
summary and trailing action icons; its delete label distinguishes the caller’s
own frame from an organizer removing somebody else’s. Visible frame numbers
remain omitted.

An original-image failure on the current frame automatically renews its
signed URL once while the loading indicator and thumbnail stay visible, and
loads the links the renewal returns without waiting for the contact sheet to
re-render. Cached gallery URLs can expire before a photo is opened even when
its thumbnail is still cached. A second failure, failed renewal, or 30 seconds
without a byte arriving offers explicit retry; each progress event restarts
that timer, so a slow download carries on. Only the current frame shows
loading, failure or Try again, and only it has a stall timer: a neighbour
loading its original has no deadline until it becomes current, and a
neighbour whose original fails waits, then renews once it is current, since
renewal always targets the open frame. Each visit to a frame gets its own
automatic renewal. Original cache keys stay stable across renewal.

On iOS, ordinary viewer dismissal keeps the selected photo, attribution and
filmstrip intact until the native fade finishes. Revoked access still clears
the viewer immediately. Changing photos or closing the viewer clears its menu
and any deferred menu action, so the next photo starts with fresh controls.
