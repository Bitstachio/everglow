import { PhotoStatus } from "generated/prisma/client";
import { eventForPhotoVisibilityInclude } from "src/moderation/moderation.types";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { PrismaService } from "src/prisma/prisma.service";

/** What a NEW_PHOTOS push says, for the one person who gets it. */
export interface NewPhotosCount {
  /** All photos of the event they can see, their own included: the number the gallery shows them. */
  photos: number;
  /** Whether they already added one of those. */
  addedOwn: boolean;
}

/** The photos of an event one person added, as Prisma groups them. Null is someone whose account is gone. */
export interface PhotosByUploader {
  addedById: string | null;
  _max: { createdAt: Date | null };
}

/** Whether someone else added a photo after this person joined. Only that is news to them. */
export const othersAddedSinceJoining = (
  groups: PhotosByUploader[],
  { userId, createdAt: joinedAt }: { userId: string; createdAt: Date },
): boolean =>
  groups.some(({ addedById, _max }) => addedById !== userId && _max.createdAt !== null && _max.createdAt > joinedAt);

/**
 * Counts for one push right before it is sent, so that it never says more than
 * the gallery shows: a photo can be hidden or removed while it waits. Null when
 * nothing is left to tell them about.
 */
export const countNewPhotos = async (
  prisma: PrismaService,
  { userId, eventId }: { userId: string; eventId: string },
): Promise<NewPhotosCount | null> => {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: eventForPhotoVisibilityInclude(userId),
  });
  const membership = event?.eventAccesses[0];
  if (!event || !membership) return null;

  const visible = await new PhotoVisibilityService(prisma).whereVisibleTo(userId, event);
  const groups = await prisma.photo.groupBy({
    by: ["addedById"],
    where: { AND: [{ eventId, status: PhotoStatus.READY }, visible] },
    _count: { _all: true },
    _max: { createdAt: true },
  });
  if (!othersAddedSinceJoining(groups, membership)) return null;
  return {
    photos: groups.reduce((total, { _count }) => total + _count._all, 0),
    addedOwn: groups.some(({ addedById }) => addedById === userId),
  };
};
