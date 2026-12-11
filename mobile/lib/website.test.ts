import * as WebBrowser from "expo-web-browser";
import { legalPageUrl, openLegalPage } from "./website";

jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));

test.each([
  ["terms", "https://everglow.social/en/terms"],
  ["privacy", "https://everglow.social/en/privacy"],
  ["childSafety", "https://everglow.social/en/child-safety"],
] as const)("the %s page is on the website", (page, url) => {
  expect(legalPageUrl(page)).toBe(url);
});

test("opens a legal page in the in-app browser", async () => {
  await openLegalPage("privacy");
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith("https://everglow.social/en/privacy");
});
