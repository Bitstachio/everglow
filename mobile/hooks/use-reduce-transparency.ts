import { AccessibilityInfo, Platform } from "react-native";
import { accessibilitySetting } from "./accessibility-setting";

/** Whether an iPhone's Reduce Transparency setting is on. Android has none. */
export const useReduceTransparency = accessibilitySetting(
  () => (Platform.OS === "ios" ? AccessibilityInfo.isReduceTransparencyEnabled() : Promise.resolve(false)),
  "reduceTransparencyChanged",
);
