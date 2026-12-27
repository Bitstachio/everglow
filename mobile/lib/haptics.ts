import * as Haptics from "expo-haptics";

/** The light tick of a choice made under the finger, such as marking a photo. Does nothing without a motor. */
export const tick = () => {
  void Haptics.selectionAsync().catch(() => undefined);
};

/** The light knock of something lifting off the page under the finger. */
export const lift = () => {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
};
