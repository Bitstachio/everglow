import { useRef, type ReactNode } from "react";
import { KeyboardAvoidingView, ScrollView, TextInput, View } from "react-native";

type FormColumnProps = {
  children: ReactNode;
  /** The main button, pinned under the fields and above the keyboard. Without one the column only scrolls. */
  footer?: ReactNode;
  /** Padding and gaps of the scrolling part. */
  contentClassName?: string;
};

/** Space kept under the field being typed in, so its rule shows too. */
const FIELD_MARGIN = 16;

/**
 * The body of a screen with fields: they scroll, and the main button stays
 * under them, above the keyboard. The field being typed in is brought into
 * view when the keyboard opens or the field grows. Put it under the top bar,
 * as a direct child of the screen.
 */
export const FormColumn = ({ children, footer, contentClassName }: FormColumnProps) => {
  const scroll = useRef<ScrollView>(null);
  const content = useRef<View>(null);
  const offset = useRef(0);
  const viewport = useRef(0);

  const showFocusedField = () => {
    if (!content.current) return;
    TextInput.State.currentlyFocusedInput()?.measureLayout(content.current, (_x, y, _width, height) => {
      const hidden = y + height + FIELD_MARGIN - offset.current - viewport.current;
      if (hidden > 0) scroll.current?.scrollTo({ y: offset.current + hidden });
    });
  };

  return (
    // Padding on Android too: with "height" the button stays under the keyboard.
    <KeyboardAvoidingView className="flex-1" behavior="padding" enabled={Boolean(footer)}>
      <ScrollView
        ref={scroll}
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onScroll={({ nativeEvent }) => {
          offset.current = nativeEvent.contentOffset.y;
        }}
        onLayout={({ nativeEvent }) => {
          viewport.current = nativeEvent.layout.height;
          showFocusedField();
        }}
        onContentSizeChange={showFocusedField}
      >
        <View ref={content} className={contentClassName}>
          {children}
        </View>
      </ScrollView>
      {footer}
    </KeyboardAvoidingView>
  );
};
