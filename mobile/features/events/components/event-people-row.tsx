import { AvatarPile } from "@/components/ui/avatar";
import { EdgePrint } from "@/components/ui/edge-print";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { PeopleRow } from "../lib/people-row";

type EventPeopleRowProps = {
  faces: PeopleRow["faces"];
  /** "12 people", in edge print. */
  count: ReactNode;
  /** "Sam, Jo and 10 others"; left out when nobody else is on the roll. */
  names?: string;
  /** Read in full by screen readers: the count, then the names. */
  accessibilityLabel: string;
  /** Opens People; without it (while selecting) the row only shows who's there. */
  onPress?: () => void;
};

/** Under the band: who's on the roll, as a pile of faces, a count and a few names. The whole row opens People. */
export const EventPeopleRow = ({ faces, count, names, accessibilityLabel, onPress }: EventPeopleRowProps) => {
  const content = (
    <>
      <AvatarPile faces={faces} />
      <View className="min-w-0 flex-1">
        <EdgePrint>{count}</EdgePrint>
        {names ? (
          <Text numberOfLines={1} className="mt-0.5 font-sans text-body text-text-2">
            {names}
          </Text>
        ) : null}
      </View>
      {onPress ? <EdgePrint tone="edge">›</EdgePrint> : null}
    </>
  );
  const className = "min-h-14 flex-row items-center gap-3 border-b border-outline-soft bg-rebate px-5 py-3";

  if (!onPress) {
    return (
      <View testID="event-people" accessible accessibilityLabel={accessibilityLabel} className={className}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      testID="event-people"
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      className={`${className} active:opacity-60`}
    >
      {content}
    </Pressable>
  );
};
