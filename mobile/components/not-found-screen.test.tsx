import { renderWithI18n } from "@/testing/render";
import { screen, userEvent } from "@testing-library/react-native";
import { NotFoundScreen } from "./not-found-screen";

const mockRouter = { canDismiss: jest.fn(() => true), dismissAll: jest.fn(), replace: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));

beforeEach(() => jest.clearAllMocks());

test.each([true, false])("says the page isn't there and leads Home, with pages under it: %s", async (hasPages) => {
  mockRouter.canDismiss.mockReturnValue(hasPages);
  await renderWithI18n(<NotFoundScreen />);

  expect(screen.getByRole("header", { name: "This page doesn’t exist" })).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Back to your events" }));
  expect(mockRouter.dismissAll).toHaveBeenCalledTimes(hasPages ? 1 : 0);
  expect(mockRouter.replace).toHaveBeenCalledWith("/");
});
