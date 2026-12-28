import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { Monochrome } from "@/components/ui/monochrome";
import { RetryingPhoto } from "@/components/ui/retrying-photo";
import { MaxTextScale } from "@/constants/text-scale";
import { LinearGradient } from "expo-linear-gradient";
import { styled } from "nativewind";
import { useTranslation } from "react-i18next";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import { describeTime } from "../lib/describe-time";
import { formatEventDay } from "../lib/event-clock";
import { eventStatus, type EventStatus } from "../lib/event-page";
import { hasEnded } from "../lib/invite-status";
import type { EventResponseDto } from "../types";
import { getEventCoverCacheKey } from "./event-cover";
import { ROLE_KEY } from "../lib/role-labels";
import { useQueueOnline, useUploadQueue } from "../lib/upload-queue";
import { notUploadedCount } from "../lib/upload-queue-view";

type EventCardProps = {
  event: EventResponseDto;
  onPress?: () => void;
  /** Injectable clock so the timing line is deterministic in tests. */
  now?: Date;
  /** Offline, when the list was last loaded ("21:40"). It replaces the timing line. */
  savedAt?: string | null;
  /**
   * Limit screen: the timing line is the calendar day the gallery closes, in
   * pencil. Home keeps its own timing.
   */
  showUntil?: boolean;
};

/** The least width, counted in normal-size text, that fits a word such as "Neighbourhood" beside the longest badge. */
const SIDE_BY_SIDE_MIN = 340;

// The ground colour, fading in over the photo so the text stays readable.
const SCRIM = ["#0E0E0E59", "#0E0E0EE6"] as const;

const Gradient = styled(LinearGradient, { className: "style" });

// Open is the one tag filled in: it's the state people act on.
type CardStatus = EventStatus | "ended";

const STATUS_CLASSES: Record<CardStatus, { box: string; text: string }> = {
  upcoming: { box: "border border-outline-soft", text: "text-text" },
  open: { box: "bg-leader", text: "text-on-leader" },
  ended: { box: "border border-outline-soft", text: "text-text" },
  closed: { box: "border border-outline-soft", text: "text-text-2" },
  underReview: { box: "border border-outline-soft", text: "text-text" },
  suspended: { box: "border border-outline-soft", text: "text-text" },
};

const StatusTag = ({ status }: { status: CardStatus }) => {
  const { t } = useTranslation(["home", "common"]);
  const classes = STATUS_CLASSES[status];
  return (
    <View className={`self-start rounded-frame px-2 py-1 ${classes.box}`}>
      <Text
        maxFontSizeMultiplier={MaxTextScale.bar}
        className={`font-mono-semibold text-edge-print uppercase ${classes.text}`}
      >
        {t(`event.status.${status}`)}
      </Text>
    </View>
  );
};

/**
 * The cover behind the card. Closed events are in black and white and fainter,
 * like a set of photos that has been taken down.
 */
const CardBackground = ({ coverUrl, event }: { coverUrl: string; event: EventResponseDto }) => {
  const photo = (
    <RetryingPhoto
      uri={coverUrl}
      cacheKey={getEventCoverCacheKey(event.id, coverUrl)}
      className="h-full w-full"
      contentFit="cover"
      cachePolicy="memory-disk"
      transition={150}
    />
  );

  return (
    <>
      <View
        pointerEvents="none"
        className={`absolute inset-0 ${event.galleryState === "CLOSED" ? "opacity-40" : "opacity-70"}`}
      >
        {event.galleryState === "CLOSED" ? <Monochrome className="h-full w-full">{photo}</Monochrome> : photo}
      </View>
      <Gradient pointerEvents="none" colors={SCRIM} className="absolute inset-0" />
    </>
  );
};

/**
 * One event in a list: the name with the status at the top right, the caller's
 * role under the title, then timing and counts. The photo is the card's background.
 * The description is on the event's own page. Role is event.accessLevel from the API.
 */
export const EventCard = ({ event, onPress, now: clock, savedAt = null, showUntil = false }: EventCardProps) => {
  // Not a default value: React Compiler skips a component with one that isn't constant.
  const now = clock ?? new Date();
  const { t } = useTranslation(["home", "common"]);
  const { width, fontScale } = useWindowDimensions();
  // The badge goes above the name: beside it, a word such as "Neighbourhood" would break in the middle.
  const stacked = width / fontScale < SIDE_BY_SIDE_MIN;
  const closed = event.galleryState === "CLOSED";
  const eventIs = eventStatus(event);
  // Its photos are still there to save, but it isn't open any more.
  const status: CardStatus = eventIs === "open" && hasEnded(event) ? "ended" : eventIs;
  // The timing doesn't say so by itself.
  const saysStatus = status === "underReview" || status === "suspended" || status === "ended";

  const timeText = describeTime(t, event, now);
  const untilText = event.galleryClosesAt
    ? t("time.until", { date: formatEventDay(event, event.galleryClosesAt, now) })
    : null;
  const untilLine = showUntil && savedAt === null ? untilText : null;
  // Offline the timing would be stale, so the card says when it was loaded instead.
  const timingLine = savedAt ? t("offline.asOf", { time: savedAt }) : (untilLine ?? timeText);
  const counts = [
    event.galleryState === "OPEN" && status !== "suspended" ? t("event.photos", { count: event.photoCount }) : null,
    t("event.members", { count: event.usage.members }),
  ]
    .filter(Boolean)
    .join(" · ");

  const queue = useUploadQueue(event.id);
  const online = useQueueOnline();
  // Only an open event's page has the uploads, to send them from.
  const notUploaded = event.galleryState === "OPEN" ? notUploadedCount(queue, online) : 0;
  const notUploadedLine = notUploaded > 0 ? t("event.notUploaded", { count: notUploaded }) : null;

  return (
    <Pressable
      testID="event-card"
      accessibilityRole="button"
      accessibilityLabel={t("event.label", {
        title: event.title,
        status: saysStatus ? `${t(`event.status.${status}`)}, ${timingLine}` : timingLine,
      })}
      onPress={onPress}
      className="mx-5 overflow-hidden rounded-paper border border-line bg-sheet active:opacity-80"
      accessibilityValue={notUploadedLine ? { text: notUploadedLine } : undefined}
    >
      {event.coverUrl ? <CardBackground coverUrl={event.coverUrl} event={event} /> : null}
      <View className="gap-2 p-4">
        <View className={stacked ? "flex-col-reverse items-start gap-2" : "flex-row items-start justify-between gap-3"}>
          <Display
            variant="roll"
            numberOfLines={2}
            maxFontSizeMultiplier={MaxTextScale.bar}
            className={`${stacked ? "" : "min-w-0 flex-1"} ${closed ? "text-text-2" : ""}`}
          >
            {event.title}
          </Display>
          <StatusTag status={status} />
        </View>
        <EdgePrint>{t(ROLE_KEY[event.accessLevel])}</EdgePrint>
        <View className="gap-1">
          <EdgePrint tone={untilLine ? "pencil" : "text"}>{timingLine}</EdgePrint>
          <EdgePrint>{counts}</EdgePrint>
          {notUploadedLine ? <EdgePrint tone="pencil">{notUploadedLine}</EdgePrint> : null}
        </View>
      </View>
    </Pressable>
  );
};
