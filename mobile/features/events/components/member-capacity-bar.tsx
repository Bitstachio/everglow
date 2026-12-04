import { View } from "react-native";

type MemberCapacityBarProps = {
  /** How many people are on the event. */
  used: number;
  /** Plan member cap. */
  limit: number;
};

/**
 * Tick bar for members against the plan limit.
 * One tick per seat; filled ticks are people already on the event.
 */
export const MemberCapacityBar = ({ used, limit }: MemberCapacityBarProps) => {
  const seats = Math.max(0, Math.floor(limit));
  if (seats === 0) return null;
  const filled = Math.min(Math.max(0, Math.floor(used)), seats);

  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: seats, now: filled }}
      className="mt-2.5 flex-row gap-0.5"
    >
      {Array.from({ length: seats }, (_, index) => (
        <View key={index} className={`h-2.5 flex-1 rounded-frame ${index < filled ? "bg-text-2" : "bg-sprocket"}`} />
      ))}
    </View>
  );
};
