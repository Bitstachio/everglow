import { colorTokens } from "@/theme/tokens";
import { render, screen } from "@testing-library/react-native";
import type { RefreshControlProps } from "react-native";
import { RefreshControl } from "./refresh-control";

// React Native's default mock discards props; retain the native boundary so colors can be checked.
jest.mock("react-native/Libraries/Components/RefreshControl/RefreshControl", () => {
  const { View } = jest.requireActual("react-native");
  return {
    __esModule: true,
    default: (props: RefreshControlProps) => <View testID="rn-refresh-control" {...props} />,
  };
});

test("applies dark theme spinner colors and forwards refresh props", async () => {
  const onRefresh = jest.fn();
  await render(<RefreshControl refreshing onRefresh={onRefresh} />);

  const control = screen.getByTestId("rn-refresh-control");
  expect(control).toHaveProp("tintColor", colorTokens.text);
  expect(control).toHaveProp("colors", [colorTokens.text]);
  expect(control).toHaveProp("progressBackgroundColor", colorTokens.sheet);
  expect(control).toHaveProp("refreshing", true);
  expect(control).toHaveProp("onRefresh", onRefresh);
});
