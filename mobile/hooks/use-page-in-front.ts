import { NavigationContext } from "expo-router/react-navigation";
import { use, useCallback, useSyncExternalStore } from "react";

/**
 * Whether the page this is on is the one in front. Always true outside a page.
 * The router's own `useIsFocused` throws there, and a sheet or a dialog can be
 * drawn without a page around it.
 */
export const usePageInFront = () => {
  const navigation = use(NavigationContext);
  const subscribe = useCallback(
    (onChange: () => void) => {
      const stops = [navigation?.addListener("focus", onChange), navigation?.addListener("blur", onChange)];
      return () => stops.forEach((stop) => stop?.());
    },
    [navigation],
  );
  return useSyncExternalStore(subscribe, () => navigation?.isFocused() ?? true);
};
