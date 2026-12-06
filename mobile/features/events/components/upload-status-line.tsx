import { EdgePrint } from "@/components/ui/edge-print";
import { AppIcon } from "@/components/ui/app-icon";
import { colorTokens } from "@/theme/tokens";
import { WarningCircle } from "phosphor-react-native";
import { Pressable, Text, View } from "react-native";
import type { FooterAction } from "./event-footer";

type UploadStatusLineProps = {
  /** "Developing 1 of 5", "1 didn’t take · offline". */
  text: string;
  /** Opens the queue for progress or recovery controls. */
  action: FooterAction;
  needsAttention?: boolean;
};

/**
 * One line over the shutter while photos are in the queue: how they're doing,
 * in body text so it reads at a glance, and the one thing to do about it.
 */
export const UploadStatusLine = ({ text, action, needsAttention = false }: UploadStatusLineProps) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={action.accessibilityLabel}
    accessibilityValue={{ text }}
    accessibilityLiveRegion="polite"
    onPress={action.onPress}
    hitSlop={8}
    className="mx-5 min-h-11 flex-row items-center justify-between rounded-frame border border-outline-soft bg-sheet px-3.5 active:opacity-60"
  >
    <Text numberOfLines={1} className="flex-1 font-sans text-body text-text">
      {text}
    </Text>
    <View pointerEvents="none" className="min-h-11 flex-row items-center justify-center gap-1.5 pl-3.5">
      {needsAttention ? (
        <AppIcon
          icon={WarningCircle}
          size="sm"
          color={colorTokens.text}
          testID="uploads-need-attention"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      ) : null}
      <EdgePrint tone="text">{action.title}</EdgePrint>
    </View>
  </Pressable>
);
