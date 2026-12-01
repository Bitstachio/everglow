import { H2 } from "@/components/ui/heading";
import { IconButton } from "@/components/ui/icon-button";
import { BackButton } from "@/components/ui/top-bar";
import i18n from "@/i18n/instance";
import { colorTokens } from "@/theme/tokens";
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, type ReactNode } from "react";
import { Animated, Modal, Pressable, View } from "react-native";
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
  // Exit animation (both platforms) and Modal onDismiss (iOS / tests) can both
  // signal that the sheet is gone; notify once so callers do not run twice.
  const closedNotified = useRef(false);
  useEffect(() => {
    if (visible) closedNotified.current = false;
  }, [visible]);
  const notifyClosed = () => {
    if (!onClosed || closedNotified.current) return;
    closedNotified.current = true;
    onClosed();
  };

  // Wait for the exit animation before unmounting, and before navigating or
  // opening a picker (Fabric remounts when replace runs too early on Android).
  const { presented, scrimOpacity, sheetTranslateY, pointerEvents } = useBottomSheetPresentation(visible, notifyClosed);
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
      onDismiss={notifyClosed}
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
                  <H2 className="min-w-0 flex-1">{title}</H2>
                  <IconButton accessibilityLabel={closeLabel} onPress={onClose}>
                    <Ionicons name="close" size={18} color={colorTokens.muted} />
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
