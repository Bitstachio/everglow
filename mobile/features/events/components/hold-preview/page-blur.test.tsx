import { render, screen } from "@testing-library/react-native";
import { createRef } from "react";
import { Platform, type View } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { PageBlur } from "./page-blur";

let mockReduceTransparency = false;
jest.mock("@/hooks/use-reduce-transparency", () => ({ useReduceTransparency: () => mockReduceTransparency }));
jest.mock("react-native-worklets", () => jest.requireActual("react-native-worklets/src/mock"));

const page = createRef<View>();
const Behind = ({ amount = 1 }) => <PageBlur page={page} amount={useSharedValue(amount)} />;

afterEach(() => {
  mockReduceTransparency = false;
  jest.restoreAllMocks();
});

test.each([
  { phone: "an iPhone", os: "ios", version: "18.0", reduced: false, blurs: true },
  { phone: "an iPhone with Reduce Transparency", os: "ios", version: "18.0", reduced: true, blurs: false },
  { phone: "Android 12", os: "android", version: 31, reduced: false, blurs: true },
  { phone: "Android 11", os: "android", version: 30, reduced: false, blurs: false },
] as const)("$phone: blurs $blurs, else only dims", async ({ os, version, reduced, blurs }) => {
  jest.replaceProperty(Platform, "OS", os);
  jest.spyOn(Platform, "Version", "get").mockReturnValue(version);
  mockReduceTransparency = reduced;
  await render(<Behind />);
  const [shown, missing] = blurs ? ["page-blur", "page-dim"] : ["page-dim", "page-blur"];
  expect(screen.getByTestId(shown)).toBeOnTheScreen();
  expect(screen.queryByTestId(missing)).not.toBeOnTheScreen();
});

test("the blur is never set to 0, neither before it starts nor once it has ended", async () => {
  await render(<Behind amount={0} />);
  const drawn = screen.getByTestId("page-blur");
  // What the view is made with, and what the animation sets.
  const [view] = drawn.children as (typeof drawn)[];
  expect(view.props.intensity).toBeGreaterThan(0);
  expect(drawn.props.jestAnimatedProps.value.intensity).toBeGreaterThan(0);
});
