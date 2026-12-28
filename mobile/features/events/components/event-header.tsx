import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { Photo } from "@/components/ui/photo";
import { MaxTextScale } from "@/constants/text-scale";
import { useHeldLink } from "@/hooks/use-held-link";
import { Text, View } from "react-native";
import { getEventCoverCacheKey } from "./event-cover";

type EventHeaderProps = {
  eventId: string;
  /** Null before an organizer sets one, and while the roll is suspended. */
  uri: string | null;
  title: string;
  /** What the organizer wrote about the event, in full under the name. */
  description?: string | null;
  /** Edge print under the name: when the gallery closes. Absent when it never closes. */
  sub?: string | null;
  /** Upcoming: the cover is dimmed, the frames still unexposed (07.1). The name stays bright. */
  dim?: boolean;
};

const COVER_HEIGHT = 300;

const Cover = ({ uri, cacheKey, dim }: { uri: string; cacheKey: string; dim: boolean }) => {
  const { link, onError } = useHeldLink(uri, cacheKey);
  return link ? (
    <Photo
      testID="event-cover-image"
      source={{ uri: link, cacheKey }}
      contentFit="cover"
      contentPosition={{ top: "40%" }}
      cachePolicy="memory-disk"
      onError={onError}
      className={`h-full w-full ${dim ? "opacity-45" : ""}`.trim()}
    />
  ) : null;
};

// Darkens the top for the buttons, then fades into the ground under the name.
const Fade = () => (
  <View
    pointerEvents="none"
    className="absolute left-0 right-0 top-0"
    style={{
      height: COVER_HEIGHT,
      experimental_backgroundImage:
        "linear-gradient(to bottom, rgba(14,14,14,0.35) 0%, rgba(14,14,14,0) 30%, rgba(14,14,14,0) 60%, rgba(14,14,14,1) 100%)",
    }}
  />
);

/** The top of the roll: its cover, its name over the cover's foot, its description, and when the gallery closes. */
export const EventHeader = ({ eventId, uri, title, description, sub, dim = false }: EventHeaderProps) => (
  <View>
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="absolute left-0 right-0 top-0 bg-viewer"
      style={{ height: COVER_HEIGHT }}
    >
      {uri ? <Cover uri={uri} cacheKey={getEventCoverCacheKey(eventId, uri)} dim={dim} /> : null}
      <Fade />
    </View>
    <View className="px-5" style={{ paddingTop: COVER_HEIGHT - 52 }}>
      <Display variant="event" maxFontSizeMultiplier={MaxTextScale.bigName}>
        {title}
      </Display>
      {description ? <Text className="mt-2 font-sans text-body text-text">{description}</Text> : null}
      {sub ? (
        // Wraps on a narrow phone or with large text rather than cutting the last day.
        <EdgePrint className="mt-2.5">{sub}</EdgePrint>
      ) : null}
    </View>
  </View>
);
