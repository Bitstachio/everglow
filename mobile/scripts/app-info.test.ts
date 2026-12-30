import { execFileSync } from "node:child_process";

type Config = { ios: { supportsTablet: boolean }; _internal: { modResults: { ios: { infoPlist: object } } } };

/** The app's settings after every plugin has run, as a build gets them. */
const readConfig = (): Config =>
  JSON.parse(
    execFileSync("pnpm", ["exec", "expo", "config", "--type", "introspect", "--json"], {
      encoding: "utf8",
      env: { ...process.env, EXPO_NO_TELEMETRY: "1", EXPO_PUBLIC_AUTH0_DOMAIN: "tenant.us.auth0.com" },
    }),
  );

// Three plugins can set these texts too, and one of theirs would replace the one in `app.json`.
test("the iPhone says what it uses the camera and photos for", () => {
  expect(readConfig()._internal.modResults.ios.infoPlist).toMatchObject({
    NSCameraUsageDescription:
      "Everglow uses the camera to scan invite codes, and to take your profile photo and event covers.",
    NSPhotoLibraryUsageDescription:
      "Everglow uses your photos so you can add them to events, and choose your profile photo and event covers.",
    NSPhotoLibraryAddUsageDescription: "Everglow saves event photos to your phone when you ask it to.",
  });
});

// Apple does not let an app that came out for iPad drop it later.
test("the app is for iPhone only", () => {
  expect(readConfig().ios.supportsTablet).toBe(false);
});
