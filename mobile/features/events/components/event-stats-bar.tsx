import { EdgePrint } from "@/components/ui/edge-print";
import { Circled } from "@/components/ui/circled";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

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
}: EventStatsBarProps) => (
  <View testID="event-stats" className="mt-4 border-t border-b border-outline-soft bg-rebate">
    <View className="min-h-12 flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 py-2">
      <Circled circled={circleStock} margin={RING_MARGIN} strokeWidth={2.5} seed={5} className="max-w-full shrink-0">
        <EdgePrint>{stock}</EdgePrint>
      </Circled>
      <Circled circled={circleTime} margin={RING_MARGIN} strokeWidth={2.5} seed={7} className="max-w-full shrink-0">
        <EdgePrint>{time}</EdgePrint>
      </Circled>
      {onPeople ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={peopleLabel}
          onPress={onPeople}
          hitSlop={12}
          className="shrink-0 active:opacity-60"
        >
          {people}
        </Pressable>
      ) : (
        <View accessible accessibilityLabel={peopleLabel} className="shrink-0">
          {people}
        </View>
      )}
    </View>
  </View>
);
