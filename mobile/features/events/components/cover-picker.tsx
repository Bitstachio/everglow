import { AppIcon } from "@/components/ui/app-icon";
import { ArrowMark } from "@/components/ui/arrow-mark";
import { EdgePrint } from "@/components/ui/edge-print";
import { Photo } from "@/components/ui/photo";
import { Spinner } from "@/components/ui/spinner";
import { colorTokens } from "@/theme/tokens";
import { Image } from "phosphor-react-native";
import { Pressable, Text, View } from "react-native";

type CoverPickerProps = {
  /** Edge print above the row, for example "Cover · optional". */
  heading: string;
  /** Shown when empty, for example "Add a cover". */
  emptyLabel: string;
  /** "Add a cover" or "Change the cover". */
  accessibilityLabel: string;
  /** The picked cover, already cropped on the device. */
  uri?: string;
  isPreparing: boolean;
  preparingLabel: string;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
};

/** Cover row height: taller than When (56) so a picked photo can read as a strip. Grows with large text. */
const COVER_HEIGHT = 88;

/**
 * Cover for a new event as a compact strip. Empty: a quiet "Add a cover" line.
 * Picked: the photo fills the row. Crop is still 16:9 for the real cover.
 */
export const CoverPicker = ({
  heading,
  emptyLabel,
  accessibilityLabel,
  uri,
  isPreparing,
  preparingLabel,
  disabled = false,
  onPress,
  testID,
}: CoverPickerProps) => {
  const filled = Boolean(uri) && !isPreparing;

  return (
    <View>
      <EdgePrint className="mb-2.5">{heading}</EdgePrint>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled, busy: isPreparing }}
        disabled={disabled || isPreparing}
        onPress={onPress}
        className={[
          "overflow-hidden rounded-paper border border-sprocket active:opacity-80",
          filled ? "bg-frame-empty" : "flex-row items-center justify-between gap-3 bg-frame-empty px-4 py-2",
        ].join(" ")}
        style={filled ? { height: COVER_HEIGHT } : { minHeight: COVER_HEIGHT }}
      >
        {isPreparing ? (
          <View className="flex-1 items-center justify-center">
            <Spinner label={preparingLabel} />
          </View>
        ) : uri ? (
          <>
            <Photo source={{ uri }} contentFit="cover" className="absolute inset-0 h-full w-full" />
            <View className="absolute inset-y-0 right-0 justify-center bg-scrim px-4">
              <ArrowMark shape="open" textClass="text-text-button" color={colorTokens.text} />
            </View>
          </>
        ) : (
          <>
            <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
              <AppIcon icon={Image} size="sm" color={colorTokens.edge} />
              <Text className="shrink font-display text-input-line text-text-2">{emptyLabel}</Text>
            </View>
            <ArrowMark shape="open" textClass="text-text-button" color={colorTokens.text} />
          </>
        )}
      </Pressable>
    </View>
  );
};
