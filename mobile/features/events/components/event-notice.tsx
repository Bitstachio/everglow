import { Button } from "@/components/ui/button";
import { EdgePrint } from "@/components/ui/edge-print";
import { Text, View } from "react-native";

type EventNoticeProps = {
  /** "Ended early", "Under review" or "Suspended by Everglow". */
  edge: string;
  body: string;
  /** Suspension is a safety matter, so its edge is in pencil (07.11). */
  pencil?: boolean;
  /** "What this means", drawn with the forward mark. */
  more?: { title: string; onPress: () => void };
};

/** Why nobody can add photos: it ended early, or Everglow holds the roll (07.10, 07.11), in plain words. */
export const EventNotice = ({ edge, body, pencil = false, more }: EventNoticeProps) => (
  <View accessible={!more} className="mx-5 mt-5 gap-2 border-b border-t border-outline-soft py-4">
    <EdgePrint tone={pencil ? "pencil" : "text"}>{edge}</EdgePrint>
    <Text className="font-sans text-body text-text-2">{body}</Text>
    {more ? (
      <View className="-ml-2 self-start">
        <Button variant="ghost" fullWidth={false} title={more.title} onPress={more.onPress} forward />
      </View>
    ) : null}
  </View>
);
