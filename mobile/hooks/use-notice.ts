import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Platform } from "react-native";

/** How long a notice stays on the screen. */
export const NOTICE_MS = 4000;

/**
 * The message for a screen's `Notice`. A new one takes the place of the last,
 * and each goes away by itself.
 */
export const useNotice = () => {
  const [notice, setNotice] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const showNotice = (message: string) => {
    if (timer.current) clearTimeout(timer.current);
    setNotice(message);
    timer.current = setTimeout(() => setNotice(null), NOTICE_MS);
    // Android reads the notice by itself (its live region); iOS has to be told. Queued, so a
    // sheet closing at the same moment doesn't cut it off.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
  };

  return { notice, showNotice };
};
