import { useRef } from "react";
import {
  TextInput,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView,
  type View,
} from "react-native";

/** React Native has this method; its types leave it out. */
type ScrollViewWithContent = ScrollView & { getInnerViewRef: () => View | null };

/** Space kept under the field being typed in, so its rule shows too. */
const FIELD_MARGIN = 16;

/**
 * Props for a `ScrollView` above the keyboard: the field being typed in is
 * brought into view when the keyboard opens or the field grows.
 */
export const useFocusedFieldInView = () => {
  const scroll = useRef<ScrollViewWithContent>(null);
  const offset = useRef(0);
  const viewport = useRef(0);

  const showFocusedField = () => {
    const content = scroll.current?.getInnerViewRef();
    if (!content) return;
    TextInput.State.currentlyFocusedInput()?.measureLayout(content, (_x, y, _width, height) => {
      const hidden = y + height + FIELD_MARGIN - offset.current - viewport.current;
      if (hidden > 0) scroll.current?.scrollTo({ y: offset.current + hidden });
    });
  };

  return {
    ref: scroll,
    scrollEventThrottle: 16,
    onScroll: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      offset.current = nativeEvent.contentOffset.y;
    },
    onLayout: ({ nativeEvent }: LayoutChangeEvent) => {
      viewport.current = nativeEvent.layout.height;
      showFocusedField();
    },
    onContentSizeChange: showFocusedField,
  };
};
