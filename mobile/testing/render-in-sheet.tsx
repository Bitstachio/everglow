import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { screen, within } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { renderWithI18n } from "./render";

const SMALL_PHONE = {
  frame: { x: 0, y: 0, width: 360, height: 640 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

/** Opens a dialog in a sheet, to see what scrolls (`body`) and what always stays in view (`footer`). */
export const renderInSheet = async (dialog: ReactElement) => {
  await renderWithI18n(
    <SafeAreaProvider initialMetrics={SMALL_PHONE}>
      <BottomSheet visible onClose={jest.fn()} kind="confirm" accessibilityLabel="Dialog">
        {dialog}
      </BottomSheet>
    </SafeAreaProvider>,
  );
  return { body: within(screen.getByTestId("sheet-body")), footer: within(screen.getByTestId("sheet-footer")) };
};
