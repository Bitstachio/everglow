import { IconButton } from "@/components/ui/icon-button";
import { BackButton } from "@/components/ui/top-bar";
import i18n from "@/i18n/instance";
import { colorTokens } from "@/theme/tokens";
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, type ReactNode } from "react";
import { Animated, Modal, Platform, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBottomSheetPresentation } from "./use-bottom-sheet";

type BottomSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** After the sheet has fully gone, for something that must not open over it. */
  onClosed?: () => void;
  children: ReactNode;
  title?: string;
  testID?: string;
  dismissAccessibilityLabel?: string;
  closeAccessibilityLabel?: string;
  /**
   * One level up in a nested sheet. Renders the shared back caret to the left
   * of the title (title stays left-aligned and shifts to make room). System
   * back uses this when set; the scrim and X still call `onClose`.
   */
  onBack?: () => void;
  backAccessibilityLabel?: string;
};

export const BottomSheet = ({
  visible,
  onClose,
  onClosed,
  children,
  title,
  testID,
  dismissAccessibilityLabel,
  closeAccessibilityLabel,
  onBack,
  backAccessibilityLabel,
}: BottomSheetProps) => {
  const insets = useSafeAreaInsets();
  // Android: fire after the exit animation. iOS: fire from Modal onDismiss once
  // the native modal is gone (opening a picker or another screen too early drops).
  const { presented, scrimOpacity, sheetTranslateY, pointerEvents } = useBottomSheetPresentation(
    visible,
    Platform.OS === "ios" ? undefined : onClosed,
  );
  // iOS reports the dismissal after the sheet has gone, so read the latest
  // `visible` rather than the one the Modal's callback was rendered with.
  const visibleRef = useRef(visible);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);
  const dismissLabel = dismissAccessibilityLabel ?? i18n.t("actions.dismiss", { ns: "common" });
  const closeLabel = closeAccessibilityLabel ?? i18n.t("actions.close", { ns: "common" });
  const backLabel = backAccessibilityLabel ?? i18n.t("actions.back", { ns: "common" });

  return (
    <Modal
      testID={testID}
      animationType="none"
      visible={presented}
      transparent
      onRequestClose={onBack ?? onClose}
      onDismiss={
        Platform.OS === "ios"
          ? () => {
              if (!visibleRef.current) onClosed?.();
            }
          : undefined
      }
    >
      <View className="flex-1 justify-end" pointerEvents={pointerEvents}>
        <View className="absolute inset-0">
          <Animated.View style={{ flex: 1, opacity: scrimOpacity }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={dismissLabel}
              className="flex-1 bg-scrim"
              onPress={onClose}
            />
          </Animated.View>
        </View>

        <Animated.View style={{ transform: [{ translateY: sheetTranslateY }] }}>
          <View className="border-t-2 border-text bg-sheet px-5 pt-5" style={{ paddingBottom: 24 + insets.bottom }}>
            <View className="gap-4">
              {title ? (
                <View className="flex-row items-center gap-3">
                  {onBack ? <BackButton accessibilityLabel={backLabel} onPress={onBack} /> : null}
                  <Text accessibilityRole="header" className="min-w-0 flex-1 font-display text-xl text-text">
                    {title}
                  </Text>
                  <IconButton accessibilityLabel={closeLabel} onPress={onClose}>
                    <Ionicons name="close" size={18} color={colorTokens.text2} />
                  </IconButton>
                </View>
              ) : null}

              <View className="gap-6">{children}</View>
            </View>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
};
