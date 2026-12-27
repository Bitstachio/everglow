import { act, screen, waitFor, within } from "@testing-library/react-native";

/** Measures the open sheet and lets it slide up, for one whose buttons wait until it stands still. */
export const settleSheet = async (testID: string) => {
  const surface = within(screen.getByTestId(testID)).getByTestId("sheet-surface");
  // The view that slides is the one around the surface.
  await act(async () => surface.parent?.props.onLayout({ nativeEvent: { layout: { height: 300 } } }));
  await waitFor(() => expect(surface).toHaveProp("pointerEvents", "auto"));
};
