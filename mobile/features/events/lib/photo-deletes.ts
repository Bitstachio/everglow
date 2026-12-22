import type { EventParticipantResponseDto, EventResponseDto, PhotoResponseDto } from "../types";

type AddedBy = Pick<PhotoResponseDto, "addedById">;

/** The photos left once some are taken away. The same list when there are none to take away. */
export const without = <T extends Pick<PhotoResponseDto, "id">>(photos: T[], gone: Pick<PhotoResponseDto, "id">[]) => {
  if (gone.length === 0) return photos;
  const ids = new Set(gone.map((photo) => photo.id));
  return photos.filter((photo) => !ids.has(photo.id));
};

/** The event as it counts without these photos. The same object when there are none to take away. */
export const eventWithoutPhotos = <T extends Pick<EventResponseDto, "photoCount">>(event: T, gone: AddedBy[]): T =>
  gone.length === 0 ? event : { ...event, photoCount: Math.max(0, event.photoCount - gone.length) };

/** Each person's count without these photos. The same list when there are none to take away. */
export const participantsWithoutPhotos = <T extends Pick<EventParticipantResponseDto, "userId" | "photoCount">>(
  participants: T[],
  gone: AddedBy[],
): T[] =>
  gone.length === 0
    ? participants
    : participants.map((person) => {
        const theirs = gone.filter((photo) => photo.addedById === person.userId).length;
        return theirs === 0 ? person : { ...person, photoCount: Math.max(0, person.photoCount - theirs) };
      });
