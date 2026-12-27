import { View } from "react-native";
import { cn } from "@/lib/cn";

type BottomFadeProps = {
  /** What it fades into, as #RRGGBB: the color of the surface below or behind it. */
  color: string;
  /** Where it sits and how tall it is. */
  className: string;
  testID?: string;
};

/** Photos or rows that go on under an edge fade into it instead of being cut off. */
export const BottomFade = ({ color, className, testID }: BottomFadeProps) => (
  <View
    testID={testID}
    pointerEvents="none"
    className={cn("absolute left-0 right-0", className)}
    style={{ experimental_backgroundImage: `linear-gradient(to bottom, ${color}00 0%, ${color} 100%)` }}
  />
);
