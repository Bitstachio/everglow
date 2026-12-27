import { EdgePrint } from "@/components/ui/edge-print";
import { Circled } from "@/components/ui/circled";
import { cn } from "@/lib/cn";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import type { EventParticipantResponseDto } from "../../types";
import { EventFaces, FACE_PLACES, facesWidth } from "../event-faces";
import { BAND_GAP, useStatsBarLayout } from "./use-stats-bar-layout";

type EventStatsBarProps = {
  /** Storage on the left (or Hidden when suspended). */
  stock: ReactNode;
  /** When it opens, the time left, or why it's held. */
  time: ReactNode;
  /** Their faces are on the right, and open them when `onPeople` is set. Empty while they load. */
  people: EventParticipantResponseDto[];
  /** Everyone in the event. */
  count: number;
  peopleLabel: string;
  onPeople?: () => void;
  /** Circle the time on the last day. */
  circleTime?: boolean;
  /** Circle the storage: the roll is full. */
  circleStock?: boolean;
};

// How far the pencil ring reaches past the value it circles.
const RING_MARGIN = { x: 18, y: 12 };

/** Beside a ring around the time, on both sides, so it never touches what is there. */
const RING_ROOM = 7;

/** With fewer faces the button is smaller; this keeps what a finger can hit as wide as with all of them. */
const FEWER_FACES_SLOP = { top: 12, bottom: 12, right: 12, left: 52 };

/**
 * The band under the roll's name: storage, time left, and people. When they
 * don't fit on one line, the time goes under the storage and the faces stay
 * beside them.
 */
export const EventStatsBar = ({
  stock,
  time,
  people,
  count,
  peopleLabel,
  onPeople,
  circleTime = false,
  circleStock = false,
}: EventStatsBarProps) => {
  const ringRoom = circleTime ? RING_ROOM : 0;
  const { stockRef, timeRef, slotRef, slotWidth, places, shift, onLayout } = useStatsBarLayout(count, ringRoom);
  const faces = <EventFaces people={people} count={count} places={places} />;
  const facesStyle = { width: facesWidth(count, places) };

  return (
    <View testID="event-stats" className="mt-4 border-t border-b border-outline-soft bg-rebate">
      <View className="min-h-12 flex-row items-center px-5 py-2" style={{ columnGap: BAND_GAP }}>
        <View
          testID="event-stats-texts"
          className={cn("flex-1 flex-row flex-wrap items-center", circleTime || circleStock ? "gap-y-4" : "gap-y-2")}
          style={{ columnGap: BAND_GAP }}
        >
          <View
            ref={stockRef}
            testID="event-stats-stock"
            onLayout={onLayout}
            className={cn("max-w-full shrink-0", circleStock && "py-1.5 pr-4")}
          >
            <Circled circled={circleStock} margin={RING_MARGIN} strokeWidth={2.5} seed={5}>
              <EdgePrint>{stock}</EdgePrint>
            </Circled>
          </View>
          <View
            ref={timeRef}
            testID="event-stats-time"
            onLayout={onLayout}
            className={cn("max-w-full shrink-0", circleTime && "py-1.5")}
            style={{ paddingHorizontal: ringRoom }}
          >
            {/* Moved inside its own place, so that place can be measured again. */}
            <View testID="event-stats-time-text" style={{ transform: [{ translateX: shift }] }}>
              <Circled circled={circleTime} margin={RING_MARGIN} strokeWidth={2.5} seed={7}>
                <EdgePrint>{time}</EdgePrint>
              </Circled>
            </View>
          </View>
        </View>
        {/* The faces reach out of their slot to the left, so how many there are never moves the texts. */}
        <View
          ref={slotRef}
          testID="event-stats-people"
          onLayout={onLayout}
          className="shrink-0 flex-row justify-end"
          style={{ width: slotWidth }}
        >
          {onPeople ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={peopleLabel}
              onPress={onPeople}
              hitSlop={places < FACE_PLACES ? FEWER_FACES_SLOP : 12}
              className="shrink-0 active:opacity-60"
              style={facesStyle}
            >
              {faces}
            </Pressable>
          ) : (
            <View accessible accessibilityLabel={peopleLabel} className="shrink-0" style={facesStyle}>
              {faces}
            </View>
          )}
        </View>
      </View>
    </View>
  );
};
