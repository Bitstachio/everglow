import { AccessibilityInfo } from "react-native";
import { accessibilitySetting } from "./accessibility-setting";

/** Whether the system's Reduce Motion setting is on. False until it has been read once, at launch. */
export const useReduceMotion = accessibilitySetting(
  () => AccessibilityInfo.isReduceMotionEnabled(),
  "reduceMotionChanged",
);
