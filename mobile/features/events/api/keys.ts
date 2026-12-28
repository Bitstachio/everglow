import {
  eventsControllerFindAllQueryKey,
  eventsControllerFindOneQueryKey,
  eventsControllerGetParticipantsQueryKey,
  eventsControllerListBansQueryKey,
  eventsControllerPreviewInviteQueryKey,
  photosControllerListPhotosQueryKey,
  publicInvitesControllerFindOneQueryKey,
} from "@/lib/api/generated/@tanstack/react-query.gen";

/** What the API can refuse on its own: an event, or only its photos. */
export type Refusable = "event" | "photos";

export const eventsKeys = {
  all: eventsControllerFindAllQueryKey(),
  list: (userId: string | undefined) => [...eventsKeys.all, { userId }] as const,
  detail: (eventId: string) => eventsControllerFindOneQueryKey({ path: { eventId } }),
  participants: (eventId: string) => eventsControllerGetParticipantsQueryKey({ path: { eventId } }),
  /** People removed from the event. */
  removed: (eventId: string) => eventsControllerListBansQueryKey({ path: { eventId } }),
  photos: (eventId: string) => photosControllerListPhotosQueryKey({ path: { eventId } }),
  /**
   * Contact-sheet pages. Pass gallery filters to scope the query key; defaults
   * are the full gallery.
   */
  gallery: (
    eventId: string,
    filters?: {
      addedByIds?: string[];
      uploadedFrom?: string | null;
      uploadedTo?: string | null;
    },
  ) =>
    [
      ...eventsKeys.photos(eventId),
      "gallery",
      {
        addedByIds: filters?.addedByIds && filters.addedByIds.length > 0 ? [...filters.addedByIds].sort() : null,
        uploadedFrom: filters?.uploadedFrom ?? null,
        uploadedTo: filters?.uploadedTo ?? null,
      },
    ] as const,
  /** Photos being deleted (`photo-deletes.ts`). Not under `photos`, so reloading those leaves it alone. */
  deletingPhotos: (eventId: string) => ["deletingPhotos", eventId] as const,
  /** How many photos were refused after the page that deleted them closed (`photo-deletes.ts`). */
  refusedWhileAway: (eventId: string) => ["refusedWhileAway", eventId] as const,
  /** Whether the API refused the event or its photos (`refusals.ts`). */
  refused: (what: Refusable, eventId: string) => ["refused", what, eventId] as const,
  /** The invite behind an invite token (06.4–06.13). */
  invitePreview: (token: string) => eventsControllerPreviewInviteQueryKey({ path: { token } }),
  /** What an invite says to someone signed out. */
  publicInvite: (token: string) => publicInvitesControllerFindOneQueryKey({ path: { token } }),
};
