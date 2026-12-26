import { useReduceMotion } from "@/hooks/use-reduce-motion";
import i18n from "@/i18n/instance";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBottomSheetMotion } from "./use-bottom-sheet";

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

const EMPTY_CONTENT: { children: ReactNode; header: ReactNode } = { children: null, header: null };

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
  const { presented, position, shown, onLayout, panHandlers } = useBottomSheetMotion({
    visible,
    onDismiss: onClose,
    onClosed: Platform.OS === "ios" ? undefined : onClosed,
    draggable: dismissible,
  });
  const visibleRef = useRef(visible);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);

  // Keep the last open header and body mounted through the exit animation so callers that
  // clear children on close don't collapse the closing sheet to an empty stub.
  const [retained, setRetained] = useState(() => (visible ? { children, header } : EMPTY_CONTENT));
  if (visible && (!Object.is(retained.children, children) || !Object.is(retained.header, header))) {
    setRetained({ children, header });
  } else if (!visible && !presented && retained !== EMPTY_CONTENT) {
    setRetained(EMPTY_CONTENT);
  }
  const shownHeader = visible ? header : retained.header;
  const shownChildren = visible ? children : retained.children;

  // Content taller than the sheet may be scrolls, and then a drag on it can't also move the sheet.
  const [bodyHeight, setBodyHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const scrolls = contentHeight > bodyHeight + 1;
  // A nested step is a list that scrolls by itself.
  const bodyDrags = !scrolls && !onBack;

  const dismiss = dismissible ? onClose : undefined;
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
      <KeyboardAvoidingView
        behavior="padding"
        // The sheet already ends with the bottom inset, which the keyboard covers.
        keyboardVerticalOffset={-insets.bottom}
        className="flex-1 justify-end"
        pointerEvents={visible ? "auto" : "none"}
        accessibilityElementsHidden={!visible}
        importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
      >
        <View className="absolute inset-0">
          <Animated.View style={{ flex: 1, opacity: shown }}>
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
          onLayout={onLayout}
          // With reduced motion the sheet stays in its place and fades.
          style={[{ maxHeight: "90%" }, reduceMotion ? { opacity: shown } : { transform: [{ translateY: position }] }]}
        >
          <View
            testID="sheet-surface"
            {...(bodyDrags ? panHandlers : undefined)}
            className="shrink rounded-t-3xl bg-sheet"
            style={{ paddingBottom: 24 + insets.bottom }}
          >
            <View {...(bodyDrags ? undefined : panHandlers)} className="pb-1">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={dismissLabel}
                accessibilityState={{ disabled: !dismissible }}
                disabled={!dismissible}
                // The rest of the 44 points is above the sheet, where a tap closes it too, and never over the content.
                hitSlop={{ top: 10 }}
                className="items-center pb-3 pt-6 active:opacity-60"
                onPress={dismiss}
              >
                <View className="h-1 w-10 rounded-full bg-border" />
              </Pressable>
              {shownHeader ? <View className="px-4 pb-3 pt-1">{shownHeader}</View> : null}
            </View>
            <ScrollView
              testID="sheet-body"
              className="shrink grow-0"
              contentContainerClassName="gap-6 px-4"
              scrollEnabled={scrolls}
              keyboardShouldPersistTaps="handled"
              onLayout={({ nativeEvent }) => setBodyHeight(nativeEvent.layout.height)}
              onContentSizeChange={(_, next) => setContentHeight(next)}
            >
              {shownChildren}
            </ScrollView>
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
};
