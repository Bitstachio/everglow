import { render, screen } from "@testing-library/react-native";
import { Platform } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { PageBlur } from "./page-blur";

let mockReduceTransparency = false;
jest.mock("@/hooks/use-reduce-transparency", () => ({ useReduceTransparency: () => mockReduceTransparency }));
jest.mock("react-native-worklets", () => jest.requireActual("react-native-worklets/src/mock"));

const Behind = () => <PageBlur amount={useSharedValue(1)} />;

afterEach(() => {
  mockReduceTransparency = false;
  jest.restoreAllMocks();
});

test.each([
  { phone: "an iPhone", os: "ios", version: "18.0", reduced: false, blurs: true },
  { phone: "an iPhone with Reduce Transparency", os: "ios", version: "18.0", reduced: true, blurs: false },
  { phone: "Android", os: "android", version: 35, reduced: false, blurs: false },
] as const)("$phone: blurs $blurs, else only dims", async ({ os, version, reduced, blurs }) => {
  jest.replaceProperty(Platform, "OS", os);
  jest.spyOn(Platform, "Version", "get").mockReturnValue(version);
  mockReduceTransparency = reduced;
  await render(<Behind />);
  const [shown, missing] = blurs ? ["page-blur", "page-dim"] : ["page-dim", "page-blur"];
  expect(screen.getByTestId(shown)).toBeOnTheScreen();
  expect(screen.queryByTestId(missing)).not.toBeOnTheScreen();
});
