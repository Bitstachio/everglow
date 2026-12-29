import appVersionsConfig from "./app-versions.config";

const APP_STORE = "https://apps.apple.com/app/id1234567890";
const GOOGLE_PLAY = "https://play.google.com/store/apps/details?id=com.example.app";

describe("appVersionsConfig", () => {
  const NAMES = ["IOS_MINIMUM_VERSION", "IOS_STORE_URL", "ANDROID_MINIMUM_VERSION", "ANDROID_STORE_URL"] as const;
  const original = new Map(NAMES.map((name) => [name, process.env[name]]));

  beforeEach(() => {
    for (const name of NAMES) delete process.env[name];
  });

  afterAll(() => {
    for (const [name, value] of original) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("has no limit when nothing is set, or everything is empty", () => {
    expect(appVersionsConfig()).toEqual({ ios: null, android: null });
    for (const name of NAMES) process.env[name] = "";
    expect(appVersionsConfig()).toEqual({ ios: null, android: null });
  });

  it("takes a link without a version, so it can be there before the first limit", () => {
    process.env.IOS_STORE_URL = APP_STORE;

    expect(appVersionsConfig()).toEqual({ ios: null, android: null });
  });

  it("reads each phone system by itself", () => {
    process.env.ANDROID_MINIMUM_VERSION = " 1.10.0 ";
    process.env.ANDROID_STORE_URL = GOOGLE_PLAY;

    expect(appVersionsConfig()).toEqual({ ios: null, android: { minimumVersion: "1.10.0", storeUrl: GOOGLE_PLAY } });
  });

  it.each(["1", "1.2", "v1.2.0", "1.2.0-beta", "1,2,0", "latest"])("refuses to boot with the version %s", (version) => {
    process.env.IOS_STORE_URL = APP_STORE;
    process.env.IOS_MINIMUM_VERSION = version;

    expect(() => appVersionsConfig()).toThrow("IOS_MINIMUM_VERSION must be a version such as 1.2.0");
  });

  it("refuses to boot with a version and no link", () => {
    process.env.ANDROID_MINIMUM_VERSION = "1.2.0";

    expect(() => appVersionsConfig()).toThrow("ANDROID_MINIMUM_VERSION needs ANDROID_STORE_URL");
  });

  it.each([
    ["IOS", APP_STORE],
    ["IOS", "https://apps.apple.com/ca/app/example-app/id1234567890"],
    ["ANDROID", GOOGLE_PLAY],
    ["ANDROID", `${GOOGLE_PLAY}&hl=en_CA`],
  ])("takes the app's own page for %s: %s", (platform, link) => {
    process.env[`${platform}_STORE_URL`] = link;

    expect(() => appVersionsConfig()).not.toThrow();
  });

  it.each([
    ["IOS", "apps.apple.com/app/id1"],
    ["IOS", "http://apps.apple.com/app/id1"],
    ["IOS", "https://apps.apple.com.example.com/app/id1"],
    ["IOS", "https://apps.apple.com"],
    ["IOS", "https://apps.apple.com/ca/app/example-app"],
    ["IOS", "https://apps.apple.com/ca/developer/example/id1234567890"],
    ["IOS", GOOGLE_PLAY],
    ["ANDROID", "https://play.google.com"],
    ["ANDROID", "https://play.google.com/store/apps/details"],
    ["ANDROID", "https://play.google.com/store/apps/details?id="],
    ["ANDROID", "https://play.google.com/store/apps/dev?id=1234567890"],
    ["ANDROID", APP_STORE],
  ])("refuses to boot with the link for %s: %s", (platform, link) => {
    process.env[`${platform}_STORE_URL`] = link;

    expect(() => appVersionsConfig()).toThrow(`${platform}_STORE_URL must be the app's page, such as https://`);
  });
});
