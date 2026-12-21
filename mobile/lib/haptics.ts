import * as Haptics from "expo-haptics";

/** The light tick of a choice made under the finger, such as marking a photo. Does nothing without a motor. */
export const tick = () => {
  void Haptics.selectionAsync().catch(() => undefined);
};
