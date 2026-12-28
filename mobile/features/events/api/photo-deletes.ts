import { notifyManager, skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { photosControllerRemove } from "@/lib/api/generated";
import { onAccountCleared } from "@/lib/account-cleared";
import { isApiError } from "@/lib/api/errors";
import { moderationKeys } from "@/features/moderation/api/keys";
import { runPooled } from "@/lib/run-pooled";
import { eventWithoutPhotos, participantsWithoutPhotos, without } from "../lib/photo-deletes";
import { forgetSavedPhoto } from "../lib/saved-photo-lists";
import type { EventParticipantResponseDto, EventResponseDto, PhotoResponseDto } from "../types";
import type { Gallery } from "./gallery";
import { eventsKeys } from "./keys";

/** Enough to be quick, without holding up whatever else the app asks for. */
const DELETES_AT_ONCE = 4;

/**
 * The photos being deleted, and those of them still in the event's counts: a
 * photo is counted out the moment it is gone, so an event read again after
 * that, which no longer counts it, isn't counted down for it a second time.
 */
export type DeletingPhotos = { photos: PhotoResponseDto[]; counted: PhotoResponseDto[] };

const NONE: DeletingPhotos = { photos: [], counted: [] };

/**
 * Deletes photos a few at a time, tells `onGone` of each as soon as it is gone,
 * and answers with those that couldn't be.
 */
const deletePhotos = async (
  photos: PhotoResponseDto[],
  onGone: (photo: PhotoResponseDto) => void,
): Promise<PhotoResponseDto[]> => {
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
        if (!isApiError(error) || error.status !== 404) {
          refused.push(photo);
          return;
        }
      }
      onGone(photo);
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
export const useDeletingPhotos = (eventId: string): DeletingPhotos =>
  useQuery<DeletingPhotos>({ queryKey: eventsKeys.deletingPhotos(eventId), queryFn: skipToken }).data ?? NONE;

/**
 * Photos refused after the page that deleted them closed: nobody saw them come
 * back, so the event page says so the next time it shows, and `clear` once it has.
 */
export const useRefusedWhileAway = (eventId: string) => {
  const queryClient = useQueryClient();
  const key = eventsKeys.refusedWhileAway(eventId);
  // Held while the page is closed, so the cache mustn't let go of it then.
  const count = useQuery<number>({ queryKey: key, queryFn: skipToken, gcTime: Infinity }).data ?? 0;
  return {
    count,
    hold: (refused: number) => queryClient.setQueryData<number>(key, (held) => (held ?? 0) + refused),
    clear: () => queryClient.setQueryData<number>(key, 0),
  };
};

export const useDeletePhotosMutation = (eventId: string) => {
  const queryClient = useQueryClient();

  const setDeleting = (update: (deleting: DeletingPhotos) => DeletingPhotos) =>
    queryClient.setQueryData<DeletingPhotos>(eventsKeys.deletingPhotos(eventId), (deleting) =>
      update(deleting ?? NONE),
    );
  const photosKey = eventsKeys.photos(eventId);
  const eventKey = eventsKeys.detail(eventId);
  const peopleKey = eventsKeys.participants(eventId);

  /** Out of the event's counts the moment it is gone; the page shows it gone already. */
  const countOut = (photo: PhotoResponseDto) => {
    const gone = [photo];
    forgetSavedPhoto(eventId, photo.id);
    notifyManager.batch(() => {
      setDeleting(({ photos, counted }) => ({ photos, counted: without(counted, gone) }));
      queryClient.setQueryData<EventResponseDto>(eventKey, (event) => event && eventWithoutPhotos(event, gone), {
        // Not the API's answer about the event, which is as old as it was.
        updatedAt: queryClient.getQueryState(eventKey)?.dataUpdatedAt,
      });
      queryClient.setQueryData<EventParticipantResponseDto[]>(
        peopleKey,
        (people) => people && participantsWithoutPhotos(people, gone),
      );
    });
  };

  return useMutation<PhotoResponseDto[], Error, PhotoResponseDto[]>({
    // Offline it fails at once and the photos come back, instead of waiting out of sight.
    networkMode: "always",
    onMutate: (added) => {
      setDeleting(({ photos, counted }) => ({ photos: [...photos, ...added], counted: [...counted, ...added] }));
    },
    mutationFn: (photos) => deletePhotos(photos, countOut),
    onSuccess: (refused, asked) => {
      const gone = without(asked, refused);

      notifyManager.batch(() => {
        setDeleting(({ photos, counted }) => ({ photos: without(photos, asked), counted: without(counted, asked) }));
        queryClient.setQueriesData<Gallery | PhotoResponseDto[]>({ queryKey: photosKey }, (list) => {
          if (!list) return list;
          if (Array.isArray(list)) return without(list, gone);
          return { ...list, pages: list.pages.map((page) => ({ ...page, items: without(page.items, gone) })) };
        });
      });
      // Once for all of them: the storage they freed, the reports that went with them, and why any were refused.
      for (const queryKey of [photosKey, eventKey, peopleKey, moderationKeys.reports(eventId)])
        void queryClient.invalidateQueries({ queryKey });
    },
  });
};
