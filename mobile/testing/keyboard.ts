import { act, fireEvent } from "@testing-library/react-native";
import { DeviceEventEmitter, Platform, StyleSheet } from "react-native";

type Instance = Parameters<typeof fireEvent>[0];

const SCREEN = { x: 0, y: 0, width: 390, height: 844 };
export const KEYBOARD_HEIGHT = 336;

const emit = (change: "Show" | "Hide") =>
  act(async () => {
    const endCoordinates = {
      screenX: 0,
      screenY: SCREEN.height - KEYBOARD_HEIGHT,
      width: SCREEN.width,
      height: KEYBOARD_HEIGHT,
    };
    // Android only says so once the keyboard has moved.
    DeviceEventEmitter.emit(`keyboard${Platform.OS === "android" ? "Did" : "Will"}${change}`, {
      duration: 0,
      easing: "keyboard",
      endCoordinates,
    });
  });

/** Opens the keyboard under a button that sits in a column as tall as the screen. */
export const openKeyboard = async (button: Instance) => {
  // From the parent: the test library drops events that start on a disabled button.
  await fireEvent(button.parent ?? button, "layout", { persist: () => {}, nativeEvent: { layout: SCREEN } });
  await emit("Show");
};

export const closeKeyboard = () => emit("Hide");

/** How far the keyboard lifted the column a button sits in, in points. */
export const keyboardLift = (button: Instance) => {
  for (let node: Instance | null = button; node; node = node.parent) {
    const { paddingBottom } = StyleSheet.flatten(node.props.style) ?? {};
    if (paddingBottom === KEYBOARD_HEIGHT) return KEYBOARD_HEIGHT;
  }
  return 0;
};
