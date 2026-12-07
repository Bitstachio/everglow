import {
  eventsControllerFindAllQueryKey,
  eventsControllerFindOneQueryKey,
  eventsControllerGetParticipantsQueryKey,
  eventsControllerPreviewInviteQueryKey,
  photosControllerListPhotosQueryKey,
} from "@/lib/api/generated/@tanstack/react-query.gen";

export const eventsKeys = {
  all: eventsControllerFindAllQueryKey(),
  list: (userId: string | undefined) => [...eventsKeys.all, { userId }] as const,
  detail: (eventId: string) => eventsControllerFindOneQueryKey({ path: { eventId } }),
  participants: (eventId: string) => eventsControllerGetParticipantsQueryKey({ path: { eventId } }),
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
  /**
   * The days the gallery has photos on, for the Upload date filter. Nested
   * under `photos`, so whatever refreshes the photos refreshes the days.
   */
  photoDays: (eventId: string, filters: { addedByIds: string[]; timeZone: string }) =>
    [
      ...eventsKeys.photos(eventId),
      "days",
      {
        addedByIds: filters.addedByIds.length > 0 ? [...filters.addedByIds].sort() : null,
        timeZone: filters.timeZone,
      },
    ] as const,
  /** The invite behind an invite token (06.4–06.13). */
  invitePreview: (token: string) => eventsControllerPreviewInviteQueryKey({ path: { token } }),
  /** A roll's first frames on Home. Nested under `photos`, so invalidating those refreshes it. */
  preview: (eventId: string, limit: number) =>
    photosControllerListPhotosQueryKey({ path: { eventId }, query: { limit } }),
};
