import { I18nProvider } from "@/providers/i18n-provider";
import { renderHook } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import { Alert, Linking } from "react-native";
import { useContactUs } from "./use-contact-us";

jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn().mockResolvedValue(true) }));

test("without a mail app, the address is copied and shown", async () => {
  jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("No app can open mailto"));
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  const { result } = await renderHook(() => useContactUs(), { wrapper: I18nProvider });

  await result.current("hello@everglow.social");

  expect(Clipboard.setStringAsync).toHaveBeenCalledWith("hello@everglow.social");
  expect(alert).toHaveBeenCalledWith(
    "Couldn’t open a mail app",
    "We copied the address, so you can write from somewhere else: hello@everglow.social",
  );
});
