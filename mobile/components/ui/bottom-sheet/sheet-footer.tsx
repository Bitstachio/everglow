import { createContext, use, useLayoutEffect, type ReactNode } from "react";
import { View } from "react-native";

/** Puts buttons in the footer of the sheet around, or takes them out with null. */
export const SheetFooterContext = createContext<((buttons: ReactNode) => void) | null>(null);

/**
 * The buttons of content that keeps its own state, such as a choice in a dialog. In a sheet they
 * go in its footer, where they stay in view while the content scrolls. Elsewhere they stay in place.
 */
export const SheetFooter = ({ children }: { children: ReactNode }) => {
  const setButtons = use(SheetFooterContext);
  useLayoutEffect(() => setButtons?.(children), [children, setButtons]);
  useLayoutEffect(() => () => setButtons?.(null), [setButtons]);
  return setButtons ? null : <View className="pt-2.5">{children}</View>;
};
