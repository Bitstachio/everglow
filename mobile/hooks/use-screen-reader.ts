import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/** Whether VoiceOver or TalkBack is on. False until it has been read. */
export const useScreenReader = (): boolean => {
  const [on, setOn] = useState(false);

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
      if (active) setOn(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener("screenReaderChanged", setOn);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  return on;
};
