import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { Monochrome } from "@/components/ui/monochrome";
import { RetryingPhoto } from "@/components/ui/retrying-photo";
import { formatDate } from "@/lib/format-date";
import { LinearGradient } from "expo-linear-gradient";
import { styled } from "nativewind";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";
import { describeTime } from "../lib/describe-time";
import { eventTime } from "../lib/events";
import type { EventResponseDto } from "../types";
import { getEventCoverCacheKey } from "./event-cover";
import { ROLE_KEY } from "./event-people-list";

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

// The ground colour, fading in over the photo so the text stays readable.
const SCRIM = ["#0E0E0E59", "#0E0E0EE6"] as const;

const Gradient = styled(LinearGradient, { className: "style" });

// Only Open gets a tag: it's the state people act on. The timing line and the
// Closed section already say upcoming and closed.
const OpenTag = () => {
  const { t } = useTranslation("home");
  return (
    <View className="self-start rounded-frame bg-leader px-2 py-1">
      <Text className="font-mono-semibold text-edge-print uppercase text-on-leader">{t("event.status.open")}</Text>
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
 * role under the title, then timing, counts, and the description. The photo is
 * the card's background. Role is event.accessLevel from the API.
 */
export const EventCard = ({ event, onPress, now = new Date(), savedAt = null, showUntil = false }: EventCardProps) => {
  const { t } = useTranslation(["home", "event"]);
  const closed = event.galleryState === "CLOSED";

  const timeText = describeTime(t, eventTime(event, now));
  const untilText = event.galleryClosesAt ? t("time.until", { date: formatDate(event.galleryClosesAt, now) }) : null;
  const untilLine = showUntil && savedAt === null ? untilText : null;
  // Offline the timing would be stale, so the card says when it was loaded instead.
  const timingLine = savedAt ? t("offline.asOf", { time: savedAt }) : (untilLine ?? timeText);
  const counts = [
    event.galleryState === "OPEN" ? t("event.photos", { count: event.photoCount }) : null,
    t("event.members", { count: event.usage.members }),
  ]
    .filter(Boolean)
    .join(" · ");
  const description = event.description?.trim() ?? "";

  return (
    <Pressable
      testID="event-card"
      accessibilityRole="button"
      accessibilityLabel={t("event.label", { title: event.title, status: timingLine })}
      onPress={onPress}
      className="mx-5 overflow-hidden rounded-paper border border-line bg-sheet active:opacity-80"
    >
      {event.coverUrl ? <CardBackground coverUrl={event.coverUrl} event={event} /> : null}
      <View className="gap-2 p-4">
        <View className="flex-row items-start justify-between gap-3">
          <Display variant="roll" numberOfLines={1} className={`min-w-0 flex-1 ${closed ? "text-text-2" : ""}`}>
            {event.title}
          </Display>
          {event.galleryState === "OPEN" ? <OpenTag /> : null}
        </View>
        <EdgePrint>{t(`event:${ROLE_KEY[event.accessLevel]}`)}</EdgePrint>
        <View className="gap-1">
          <EdgePrint tone={untilLine ? "pencil" : "text"}>{timingLine}</EdgePrint>
          <EdgePrint>{counts}</EdgePrint>
          {description ? (
            <Text numberOfLines={1} className="font-sans text-body text-text-2">
              {description}
            </Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
};
