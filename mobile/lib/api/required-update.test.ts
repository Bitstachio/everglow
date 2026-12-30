import axios from "axios";
import { Platform } from "react-native";
import { askForRequiredUpdate, isOlder } from "./required-update";

jest.mock("@/lib/api/axios-instance", () => ({ API_HOST_URL: "https://api.example.test" }));
jest.mock("expo-application", () => ({ nativeApplicationVersion: null }));
const application = jest.requireMock<{ nativeApplicationVersion: string | null }>("expo-application");

const STORE = "https://apps.apple.com/app/id1234567890";
let get: jest.SpyInstance;
const answer = (ios: unknown, android: unknown = null) =>
  get.mockResolvedValue({ data: { data: { ios, android }, meta: {} } });
const onPlatform = (os: typeof Platform.OS) => jest.replaceProperty(Platform, "OS", os);
const globals = globalThis as { __DEV__?: boolean };

beforeEach(() => {
  globals.__DEV__ = false;
  application.nativeApplicationVersion = "1.9.0";
  get = jest.spyOn(axios, "get");
  onPlatform("ios");
});
afterEach(() => {
  globals.__DEV__ = true;
  jest.restoreAllMocks();
});

test.each([
  ["1.9.0", "1.10.0", true],
  ["1.10.0", "1.9.0", false],
  ["1.9.9", "2.0.0", true],
  ["1.2.0", "1.2.0", false],
  ["1.2", "1.2.0", false],
  ["1.2", "1.2.1", true],
])("%s is older than %s: %s", (version, than, older) => {
  expect(isOlder(version, than)).toBe(older);
});

test("gives the store's link to a version that is too old, and only then", async () => {
  answer({ minimumVersion: "1.10.0", storeUrl: STORE });
  expect(await askForRequiredUpdate()).toBe(STORE);
  answer({ minimumVersion: "1.9.0", storeUrl: STORE });
  expect(await askForRequiredUpdate()).toBeNull();
  answer(null);
  expect(await askForRequiredUpdate()).toBeNull();
});

test("each phone system has its own limit, and the other's doesn't have to make sense", async () => {
  onPlatform("android");
  answer({ minimumVersion: "9.0.0", storeUrl: STORE });
  expect(await askForRequiredUpdate()).toBeNull();
  const googlePlay = "https://play.google.com/store/apps/details?id=social.everglow.app";
  answer("odd", { minimumVersion: "2.0.0", storeUrl: googlePlay });
  expect(await askForRequiredUpdate()).toBe(googlePlay);
});

test("waits five seconds for an answer, without the login", async () => {
  answer(null);
  await askForRequiredUpdate();
  expect(get.mock.calls).toEqual([["https://api.example.test/api/v2/app/minimum-versions", { timeout: 5000 }]]);
});

test("knows nothing without an answer", async () => {
  get.mockRejectedValue(new Error("offline, a 404, a 500 or too slow"));
  expect(await askForRequiredUpdate()).toBeUndefined();
});

test.each([
  ["a page of a Wi-Fi login", "<html>Sign in to this network</html>"],
  ["nothing", undefined],
  ["no entry for this phone", { data: { android: null } }],
  ["no data", { ios: null }],
  ["a version that isn't one", { data: { ios: { minimumVersion: "latest", storeUrl: STORE } } }],
  ["a number", { data: { ios: { minimumVersion: 2, storeUrl: STORE } } }],
  ["no link", { data: { ios: { minimumVersion: "2.0.0" } } }],
  ["a link that isn't https", { data: { ios: { minimumVersion: "2.0.0", storeUrl: "tel:911" } } }],
])("knows nothing from an odd answer: %s", async (_name, data) => {
  get.mockResolvedValue({ data });
  expect(await askForRequiredUpdate()).toBeUndefined();
});

test("a development build, the web preview and a build without a version never ask", async () => {
  answer({ minimumVersion: "9.0.0", storeUrl: STORE });
  globals.__DEV__ = true;
  expect(await askForRequiredUpdate()).toBeNull();
  globals.__DEV__ = false;
  application.nativeApplicationVersion = null;
  expect(await askForRequiredUpdate()).toBeNull();
  application.nativeApplicationVersion = "1.9.0";
  onPlatform("web");
  expect(await askForRequiredUpdate()).toBeNull();
  expect(get).not.toHaveBeenCalled();
});
