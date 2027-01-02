import { NotificationStatus, NotificationType, Prisma } from "generated/prisma/client";
import { lockForTransaction } from "src/prisma/advisory-lock";
import { NotificationDataByType } from "./notification-catalogue";
import { REMOVED_PHOTOS_COLLECT_MINUTES, REMOVED_PHOTOS_MIN_GAP_MINUTES } from "./notifications.constants";

/** What to do about one more removed photo: nothing, as a waiting push now counts it, or queue a push. */
export type RemovedPhotoPlan = { joined: true } | { joined: false; photos: number; sendAt: Date };

/**
 * One push about all the photos someone had removed from an event
 * (docs/notifications.md §3, "Removed photos"). The first one waits a few
 * minutes, and photos removed meanwhile join it. A later one waits until the
 * last is an hour old, counts those too, and takes its place on the phone.
 */
export const planRemovedPhotoPush = async (
  tx: Prisma.TransactionClient,
  userId: string,
  eventId: string,
  now = new Date(),
): Promise<RemovedPhotoPlan> => {
  // Two photos removed at once take turns, so the second joins the first one's push.
  await lockForTransaction(tx, `removed-photos-push:${eventId}:${userId}`);
  const earlier = await tx.notification.findMany({
    where: { userId, type: NotificationType.PHOTO_REMOVED, data: { path: ["eventId"], equals: eventId } },
    orderBy: { createdAt: "desc" },
    select: { id: true, data: true, sentAt: true, status: true, claimedUntil: true },
  });
  if (earlier.length === 0) return { joined: false, photos: 1, sendAt: after(now, REMOVED_PHOTOS_COLLECT_MINUTES) };

  const [last] = earlier;
  const data = last.data as NotificationDataByType["PHOTO_REMOVED"];
  const photos = (data.photos ?? 1) + 1;
  // Not one that is being sent: its count is already on the way.
  const { count: joined } = await tx.notification.updateMany({
    where: {
      id: last.id,
      status: NotificationStatus.PENDING,
      OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }],
    },
    data: { data: { ...data, photos } },
  });
  if (joined > 0) return { joined: true };

  const isBeingSent = last.status === NotificationStatus.PENDING;
  const lastSentAt = Math.max(isBeingSent ? now.getTime() : 0, ...earlier.map(({ sentAt }) => sentAt?.getTime() ?? 0));
  return {
    joined: false,
    photos,
    sendAt: new Date(
      Math.max(
        after(now, REMOVED_PHOTOS_COLLECT_MINUTES).getTime(),
        after(new Date(lastSentAt), REMOVED_PHOTOS_MIN_GAP_MINUTES).getTime(),
      ),
    ),
  };
};

/**
 * Whether a later push about the same person's photos in the same event is
 * waiting or was sent: it counts these photos too, so this one is not sent
 * anymore. After an outage it could otherwise put the lower number back.
 */
export const isCountedInLaterPush = async (
  db: Pick<Prisma.TransactionClient, "notification">,
  { userId, eventId, createdAt }: { userId: string; eventId: string; createdAt: Date },
): Promise<boolean> =>
  (await db.notification.count({
    where: {
      userId,
      type: NotificationType.PHOTO_REMOVED,
      data: { path: ["eventId"], equals: eventId },
      createdAt: { gt: createdAt },
    },
  })) > 0;

const after = (time: Date, minutes: number): Date => new Date(time.getTime() + minutes * 60_000);
