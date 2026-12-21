import { useReduceMotion } from "@/hooks/use-reduce-motion";
import i18n from "@/i18n/instance";
import { useEffect, useRef, type ReactNode } from "react";
import { Animated, Modal, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBottomSheetPresentation } from "./use-bottom-sheet";
import { useSheetDrag } from "./use-sheet-drag";

type BottomSheetShellProps = {
  visible: boolean;
  onClose: () => void;
  onClosed?: () => void;
  /** System back. The scrim, grabber, and swipe still call `onClose`. */
  onBack?: () => void;
  children: ReactNode;
  header?: ReactNode;
  testID?: string;
  dismissAccessibilityLabel?: string;
  /** Accessible name of the sheet. Task sheets pass their title. */
  accessibilityLabel?: string;
  /** While an action is running, every dismiss path is blocked. */
  dismissible?: boolean;
};

export const BottomSheetShell = ({
  visible,
  onClose,
  onClosed,
  onBack,
  children,
  header,
  testID,
  dismissAccessibilityLabel,
  accessibilityLabel,
  dismissible = true,
}: BottomSheetShellProps) => {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  // Android: fire after the exit animation. iOS: fire from Modal onDismiss once
  // the native modal is gone (opening a picker or another screen too early drops).
  const { presented, scrimOpacity, sheetTranslateY, pointerEvents } = useBottomSheetPresentation(
    visible,
    Platform.OS === "ios" ? undefined : onClosed,
    reduceMotion,
  );
  const visibleRef = useRef(visible);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);

  const dismiss = dismissible ? onClose : undefined;
  const { offset, panHandlers, reset, hold } = useSheetDrag(onClose, dismissible);
  // A sheet dragged shut slides away from where the finger left it, and opens at rest next time.
  useEffect(() => {
    if (visible) reset();
    else hold();
  }, [visible, reset, hold]);

  const dismissLabel = dismissAccessibilityLabel ?? i18n.t("actions.dismiss", { ns: "common" });

  return (
    <Modal
      testID={testID}
      animationType="none"
      visible={presented}
      transparent
      // Only while open. A closed Modal that keeps accessibilityViewIsModal still
      // hides the host screen from queries and assistive tech.
      accessibilityViewIsModal={visible}
      accessibilityLabel={accessibilityLabel}
      onRequestClose={dismissible ? (onBack ?? onClose) : () => undefined}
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
              accessibilityState={{ disabled: !dismissible }}
              disabled={!dismissible}
              className="flex-1 bg-scrim"
              onPress={dismiss}
            />
          </Animated.View>
        </View>

        <Animated.View
          style={{
            opacity: reduceMotion ? scrimOpacity : 1,
            transform: [{ translateY: Animated.add(sheetTranslateY, offset) }],
          }}
        >
          <View className="rounded-t-3xl bg-sheet" style={{ paddingBottom: 24 + insets.bottom }}>
            <View {...panHandlers} className="pt-3">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={dismissLabel}
                accessibilityState={{ disabled: !dismissible }}
                disabled={!dismissible}
                hitSlop={{ top: 8, bottom: 8 }}
                className="items-center py-3"
                onPress={dismiss}
              >
                <View className="h-1 w-10 rounded-full bg-border" />
              </Pressable>
            </View>

            <View className="mt-1 gap-4 px-4">
              {header}
              <View className="gap-6">{children}</View>
            </View>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
};
