import { useReduceMotion } from "@/hooks/use-reduce-motion";
import i18n from "@/i18n/instance";
import { colorTokens } from "@/theme/tokens";
import { LinearGradient } from "expo-linear-gradient";
import { NavigationBar } from "expo-navigation-bar";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaFrame, useSafeAreaInsets } from "react-native-safe-area-context";
import { SheetFooterContext } from "./sheet-footer";
import { useBottomSheetMotion } from "./use-bottom-sheet";
import { SheetRoomContext } from "./use-sheet-room";

type BottomSheetShellProps = {
  visible: boolean;
  onClose: () => void;
  onClosed?: () => void;
  /** System back. The scrim, grabber, and swipe still call `onClose`. */
  onBack?: () => void;
  children: ReactNode;
  header?: ReactNode;
  /** The sheet's buttons. They stay in view under the body when it scrolls. */
  footer?: ReactNode;
  testID?: string;
  dismissAccessibilityLabel?: string;
  /** Accessible name of the sheet. Task sheets pass their title. */
  accessibilityLabel?: string;
  /** While an action is running, every dismiss path is blocked. */
  dismissible?: boolean;
  /**
   * Taps in the sheet count only once it stands still. For an action that can't
   * be undone: the sheet slides up under the finger that opened it, so the
   * second tap of a double tap would land on it.
   */
  waitsToSettle?: boolean;
};

type SheetContent = { children: ReactNode; header: ReactNode; footer: ReactNode };

const EMPTY_CONTENT: SheetContent = { children: null, header: null, footer: null };

/** From clear to the sheet's own color. */
const FADE = [`${colorTokens.sheet}00`, colorTokens.sheet] as const;

export const BottomSheetShell = ({
  visible,
  onClose,
  onClosed,
  onBack,
  children,
  header,
  footer,
  testID,
  dismissAccessibilityLabel,
  accessibilityLabel,
  dismissible = true,
  waitsToSettle = false,
}: BottomSheetShellProps) => {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useSafeAreaFrame();
  const reduceMotion = useReduceMotion();
  // Android: fire after the exit animation. iOS: fire from Modal onDismiss once
  // the native modal is gone (opening a picker or another screen too early drops).
  const { presented, atRest, position, shown, onLayout, panHandlers } = useBottomSheetMotion({
    visible,
    onDismiss: onClose,
    onClosed: Platform.OS === "ios" ? undefined : onClosed,
    draggable: dismissible,
  });
  const visibleRef = useRef(visible);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);

  const [scrolled, setScrolled] = useState(0);
  // Each is measured on its own, in any order. 0 until this opening has measured it.
  const [surfaceHeight, setSurfaceHeight] = useState(0);
  const [bodyHeight, setBodyHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  /** Once the content asked for it, the height the sheet keeps. */
  const [keptHeight, setKeptHeight] = useState<number | null>(null);
  const keepHeight = useCallback(() => setKeptHeight((kept) => kept ?? (surfaceHeight || null)), [surfaceHeight]);

  // The nested step and the one before it each start at their top, however far the other was scrolled.
  // A closing sheet keeps the step it shows.
  const [isNested, setIsNested] = useState(Boolean(onBack));
  if (visible && isNested !== Boolean(onBack)) {
    setIsNested(Boolean(onBack));
    setScrolled(0);
  }

  // Keep the last open header, body and footer mounted through the exit animation so callers that
  // clear children on close don't collapse the closing sheet to an empty stub.
  const [retained, setRetained] = useState<SheetContent>(() =>
    visible ? { children, header, footer } : EMPTY_CONTENT,
  );
  if (
    visible &&
    (!Object.is(retained.children, children) ||
      !Object.is(retained.header, header) ||
      !Object.is(retained.footer, footer))
  ) {
    setRetained({ children, header, footer });
    // Opened anew. Not when it has closed: an emptied sheet can still be measured once after that.
    if (retained === EMPTY_CONTENT) {
      setSurfaceHeight(0);
      setBodyHeight(0);
      setContentHeight(0);
    }
  } else if (!visible && !presented && retained !== EMPTY_CONTENT) {
    setRetained(EMPTY_CONTENT);
    setScrolled(0);
    setKeptHeight(null);
  }
  const shownHeader = visible ? header : retained.header;
  const shownChildren = visible ? children : retained.children;
  /** Buttons the content put here itself. They go when the content does. */
  const [ownButtons, setOwnButtons] = useState<ReactNode>(null);
  const shownFooter = (visible ? footer : retained.footer) ?? ownButtons;

  // Content taller than the sheet may be scrolls, and then a drag on it can't also move the sheet.
  // Until both are known nothing counts as out of view, or content would make room before there is a height to keep.
  const isMeasured = surfaceHeight > 0 && bodyHeight > 0;
  // The same object until something changes: content that reads it and puts buttons in the footer would go round forever.
  const room = useMemo(
    () => ({ height: bodyHeight, overflow: isMeasured ? contentHeight - bodyHeight : 0, keepHeight }),
    [bodyHeight, contentHeight, isMeasured, keepHeight],
  );
  const scrolls = contentHeight > bodyHeight + 1;
  const hasMoreBelow = scrolls && scrolled + bodyHeight < contentHeight - 1;
  // A nested step is a list, dragged to scroll.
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
      {visible ? <NavigationBar style="light" /> : null}
      <KeyboardAvoidingView
        behavior="padding"
        // The sheet already ends with the bottom inset, which the keyboard covers.
        keyboardVerticalOffset={-insets.bottom}
        className="flex-1 justify-end"
        // Android first lays a modal out without the system bars, and a moment later as tall as the window. The sheet
        // may only be measured against the second, or it makes room, and keeps a height, that it doesn't need.
        style={{ minHeight: windowHeight }}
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
            pointerEvents={waitsToSettle && !atRest ? "box-only" : "auto"}
            onLayout={({ nativeEvent }) => setSurfaceHeight(nativeEvent.layout.height)}
            {...(bodyDrags ? panHandlers : undefined)}
            className="shrink rounded-t-3xl bg-sheet"
            style={{ paddingBottom: 24 + insets.bottom, height: keptHeight ?? undefined }}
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
              key={isNested ? "nested" : "first"}
              testID="sheet-body"
              scrollEventThrottle={16}
              onScroll={({ nativeEvent }) => setScrolled(nativeEvent.contentOffset.y)}
              // In a sheet that keeps its height the body takes up what is left, so the footer stays at the bottom.
              className={`shrink ${keptHeight === null ? "grow-0" : "grow"}`}
              // Scrolled down, content that gets shorter would be pulled back and move under the finger. It never
              // gets longer than it was: a pull past either end springs back.
              contentContainerStyle={{
                minHeight: keptHeight !== null && scrolled > 0 ? Math.min(contentHeight, scrolled + bodyHeight) : 0,
              }}
              scrollEnabled={scrolls}
              keyboardShouldPersistTaps="handled"
              onLayout={({ nativeEvent }) => setBodyHeight(nativeEvent.layout.height)}
              onContentSizeChange={(_, next) => setContentHeight(next)}
            >
              {/* Its own view: on a phone, a class for the content next to `contentContainerStyle` is dropped. */}
              <View className="gap-6 px-4">
                <SheetRoomContext value={room}>
                  <SheetFooterContext value={setOwnButtons}>{shownChildren}</SheetFooterContext>
                </SheetRoomContext>
              </View>
            </ScrollView>
            {shownFooter ? (
              <View testID="sheet-footer" className="px-4 pt-4">
                {hasMoreBelow ? (
                  // Over the last lines in view, so they are seen to go on under the buttons.
                  <View testID="sheet-more-below" pointerEvents="none" className="absolute inset-x-0 bottom-full h-8">
                    <LinearGradient colors={FADE} style={{ flex: 1 }} />
                  </View>
                ) : null}
                {shownFooter}
              </View>
            ) : null}
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
};
