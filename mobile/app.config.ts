import "tsx/cjs";
import { existsSync } from "fs";
import { ConfigContext, ExpoConfig } from "expo/config";
import { AUTH0_CUSTOM_SCHEME, env } from "./lib/env";
import { assertReleaseSettings } from "./lib/release-settings";
import { withStoreBuildCheck } from "./lib/store-build-check";

// Expo sets this for a release build, whether Xcode, Gradle or its own commands
// start it, and reads this file before it bundles the app.
if (process.env.NODE_ENV === "production") assertReleaseSettings(env);

// Lets Android phones get pushes. Not in the repo. A build without it works, but one
// for Google Play stops: docs/notifications.md §6.
const GOOGLE_SERVICES_FILE = "google-services.json";

// The Auth0 domain is injected into the react-native-auth0 config plugin at
// prebuild time so the native callback URLs are registered correctly. It comes
// from the shared Zod env schema so prebuild and the app agree.

const createConfig = ({ config, projectRoot }: ConfigContext): ExpoConfig => ({
  ...config,
  name: config.name ?? "Everglow",
  slug: config.slug ?? "everglow",
  android: {
    ...config.android,
    ...(existsSync(`${projectRoot}/${GOOGLE_SERVICES_FILE}`) && { googleServicesFile: `./${GOOGLE_SERVICES_FILE}` }),
  },
  plugins: [
    ...(config.plugins ?? []),
    [
      "react-native-auth0",
      {
        domain: env.EXPO_PUBLIC_AUTH0_DOMAIN,
        customScheme: AUTH0_CUSTOM_SCHEME,
      },
    ],
  ],
});

export default (context: ConfigContext): ExpoConfig => withStoreBuildCheck(createConfig(context));
