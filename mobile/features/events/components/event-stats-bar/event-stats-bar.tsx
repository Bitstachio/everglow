import { EdgePrint } from "@/components/ui/edge-print";
import { Circled } from "@/components/ui/circled";
import { cn } from "@/lib/cn";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useCenteredTime } from "./use-centered-time";

type EventStatsBarProps = {
  /** Storage on the left (or Hidden when suspended). */
  stock: ReactNode;
  /** When it opens, the time left, or why it's held. */
  time: ReactNode;
  /** The faces of the people in the event, on the right; opens them when `onPeople` is set. */
  people: ReactNode;
  peopleLabel: string;
  onPeople?: () => void;
  /** Circle the time on the last day. */
  circleTime?: boolean;
  /** Circle the storage: the roll is full. */
  circleStock?: boolean;
};

// How far the pencil ring reaches past the value it circles.
const RING_MARGIN = { x: 18, y: 12 };

/** The band under the roll's name: storage, time left, and people. */
export const EventStatsBar = ({
  stock,
  time,
  people,
  peopleLabel,
  onPeople,
  circleTime = false,
  circleStock = false,
}: EventStatsBarProps) => {
  const { stockRef, timeRef, peopleRef, shift, onLayout } = useCenteredTime();
  const circled = circleTime || circleStock;

  return (
    <View testID="event-stats" className="mt-4 border-t border-b border-outline-soft bg-rebate">
      <View
        className={cn(
          "min-h-12 flex-row flex-wrap items-center justify-between gap-x-3 px-5 py-2",
          circled ? "gap-y-4" : "gap-y-2",
        )}
      >
        {/* The padding is room for the ring, so it never touches what is beside it. */}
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
          className={cn("max-w-full shrink-0", circleTime && "px-2 py-1.5")}
          style={{ transform: [{ translateX: shift }] }}
        >
          <Circled circled={circleTime} margin={RING_MARGIN} strokeWidth={2.5} seed={7}>
            <EdgePrint>{time}</EdgePrint>
          </Circled>
        </View>
        {onPeople ? (
          <Pressable
            ref={peopleRef}
            testID="event-stats-people"
            accessibilityRole="button"
            accessibilityLabel={peopleLabel}
            onPress={onPeople}
            onLayout={onLayout}
            hitSlop={12}
            className="shrink-0 active:opacity-60"
          >
            {people}
          </Pressable>
        ) : (
          <View
            ref={peopleRef}
            testID="event-stats-people"
            accessible
            accessibilityLabel={peopleLabel}
            onLayout={onLayout}
            className="shrink-0"
          >
            {people}
          </View>
        )}
      </View>
    </View>
  );
};
