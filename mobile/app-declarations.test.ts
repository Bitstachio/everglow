import type { ExpoConfig } from "expo/config";
import { compileModsAsync, withPlugins } from "expo/config-plugins";
import appJson from "./app.json";

// Published in a form Jest can't read. Only needed for a plist on disk, and this reads none.
jest.mock("plist", () => ({}));

const app = appJson.expo as unknown as ExpoConfig;

/** What the plugins write into the native projects, without writing any file. */
const readNative = async () => {
  const config = withPlugins({ ...app, _internal: { projectRoot: process.cwd() } }, app.plugins as never);
  const compiled = await compileModsAsync(config, {
    projectRoot: process.cwd(),
    introspect: true,
    platforms: ["ios", "android"],
    assertMissingModProviders: false,
  });
  const { manifest } = compiled._internal?.modResults.android.manifest as {
    manifest: { "uses-permission": { $: { "android:name": string } }[] };
  };
  return {
    infoPlist: compiled.ios?.infoPlist ?? {},
    permissions: manifest["uses-permission"].map(({ $ }) => $["android:name"]),
  };
};

test("every permission text on an iPhone is our own, and none comes from a library", async () => {
  const { infoPlist } = await readNative();
  const texts = Object.entries(infoPlist).filter(([key]) => key.endsWith("UsageDescription"));

  expect(texts.map(([key]) => key).sort()).toEqual([
    "NSCameraUsageDescription",
    "NSFaceIDUsageDescription",
    "NSMicrophoneUsageDescription",
    "NSPhotoLibraryAddUsageDescription",
    "NSPhotoLibraryUsageDescription",
  ]);
  for (const [, text] of texts) expect(text).toMatch(/^Everglow /);
});

test("the config plugins add no Android permission that the app doesn't use", async () => {
  const { permissions } = await readNative();
  const blocked = app.android?.blockedPermissions ?? [];

  expect(permissions.filter((name) => !blocked.includes(name)).sort()).toEqual([
    "android.permission.CAMERA",
    "android.permission.INTERNET",
    "android.permission.READ_EXTERNAL_STORAGE",
    "android.permission.VIBRATE",
    "android.permission.WRITE_EXTERNAL_STORAGE",
  ]);
});
