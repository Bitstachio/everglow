import { notifyManager, skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { photosControllerRemove } from "@/lib/api/generated";
import { onAccountCleared } from "@/lib/account-cleared";
import { isApiError } from "@/lib/api/errors";
import { runPooled } from "@/lib/run-pooled";
import { eventWithoutPhotos, participantsWithoutPhotos, without } from "../lib/photo-deletes";
import type { EventParticipantResponseDto, EventResponseDto, PhotoResponseDto } from "../types";
import type { Gallery } from "./gallery";
import { eventsKeys } from "./keys";

/** Enough to be quick, without holding up whatever else the app asks for. */
const DELETES_AT_ONCE = 4;

const NONE: PhotoResponseDto[] = [];

/** Deletes photos a few at a time, and answers with those that couldn't be. */
const deletePhotos = async (photos: PhotoResponseDto[]): Promise<PhotoResponseDto[]> => {
  const refused: PhotoResponseDto[] = [];
  let signedOut = false;
  const unsubscribe = onAccountCleared(() => {
    signedOut = true;
  });
  await runPooled(
    photos.map((photo) => async () => {
      try {
        if (signedOut) throw new Error("Signed out");
        await photosControllerRemove({ path: { photoId: photo.id }, throwOnError: true });
      } catch (error) {
        // Another device may already have removed it. That is the requested outcome.
        if (!isApiError(error) || error.status !== 404) refused.push(photo);
      }
    }),
    DELETES_AT_ONCE,
  );
  unsubscribe();
  return refused;
};

/**
 * The photos being deleted. The page leaves them out from the tap on, and one
 * the server refuses comes back. They are kept beside the lists they are in,
 * so a photo leaves both in one render, and deleting goes on if the page closes.
 */
export const useDeletingPhotos = (eventId: string): PhotoResponseDto[] =>
  useQuery<PhotoResponseDto[]>({ queryKey: eventsKeys.deletingPhotos(eventId), queryFn: skipToken }).data ?? NONE;

export const useDeletePhotosMutation = (eventId: string) => {
  const queryClient = useQueryClient();

  const setDeleting = (update: (deleting: PhotoResponseDto[]) => PhotoResponseDto[]) =>
    queryClient.setQueryData<PhotoResponseDto[]>(eventsKeys.deletingPhotos(eventId), (deleting) =>
      update(deleting ?? NONE),
    );

  return useMutation<PhotoResponseDto[], Error, PhotoResponseDto[]>({
    // Offline it fails at once and the photos come back, instead of waiting out of sight.
    networkMode: "always",
    onMutate: (photos) => {
      setDeleting((deleting) => [...deleting, ...photos]);
    },
    mutationFn: deletePhotos,
    onSuccess: (refused, photos) => {
      const gone = without(photos, refused);
      const photosKey = eventsKeys.photos(eventId);
      const eventKey = eventsKeys.detail(eventId);
      const peopleKey = eventsKeys.participants(eventId);

      notifyManager.batch(() => {
        setDeleting((deleting) => without(deleting, photos));
        queryClient.setQueriesData<Gallery | PhotoResponseDto[]>({ queryKey: photosKey }, (list) => {
          if (!list) return list;
          if (Array.isArray(list)) return without(list, gone);
          return { ...list, pages: list.pages.map((page) => ({ ...page, items: without(page.items, gone) })) };
        });
        queryClient.setQueryData<EventResponseDto>(eventKey, (event) => event && eventWithoutPhotos(event, gone));
        queryClient.setQueryData<EventParticipantResponseDto[]>(
          peopleKey,
          (people) => people && participantsWithoutPhotos(people, gone),
        );
      });
      // Once for all of them: the storage they freed, and why any were refused.
      for (const queryKey of [photosKey, eventKey, peopleKey]) void queryClient.invalidateQueries({ queryKey });
    },
  });
};
