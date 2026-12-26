import { type ReactNode } from "react";
import { View } from "react-native";
import { EdgePrint } from "./edge-print";

type IndexGroupProps = {
  /** What the rows have in common. Leave out for a last group that needs no name, such as Sign out. */
  title?: string;
  children: ReactNode;
};

/** Rows of an index that belong together, under a small heading. Space the groups with `gap` on their parent. */
export const IndexGroup = ({ title, children }: IndexGroupProps) => (
  <View>
    {title ? (
      <EdgePrint accessibilityRole="header" className="pb-3">
        {title}
      </EdgePrint>
    ) : null}
    <View className="border-t border-line">{children}</View>
  </View>
);
