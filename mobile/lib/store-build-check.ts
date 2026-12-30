import type { ExpoConfig } from "expo/config";
import { CodeGenerator, withAppBuildGradle } from "expo/config-plugins";

const MISSING_FILE =
  "This Android app bundle would never get a push notification: google-services.json was not in mobile/ when the Android project was made. " +
  "Download it from our Firebase project and put it in mobile/. In mobile/, run pnpm exec expo prebuild --platform android, then build again. " +
  "See docs/notifications.md, section 6.";

// Google Play takes only an app bundle, and nothing else here makes one: the smoke
// tests build an APK, and so does pnpm android. Expo adds Google's plugin only when
// it has the file, so the plugin tells whether this project was made with it.
const CHECK = `gradle.taskGraph.whenReady { graph ->
    if (graph.hasTask("\${project.path}:packageReleaseBundle") && !plugins.hasPlugin("com.google.gms.google-services")) {
        throw new GradleException("${MISSING_FILE}")
    }
}`;

/** Stops a build for Google Play that was made without the file Android needs for push. */
export const withStoreBuildCheck = (config: ExpoConfig): ExpoConfig =>
  withAppBuildGradle(config, (gradle) => {
    gradle.modResults.contents = CodeGenerator.mergeContents({
      src: gradle.modResults.contents,
      newSrc: CHECK,
      tag: "everglow-store-build-check",
      anchor: /^android \{/m,
      offset: 0,
      comment: "//",
    }).contents;
    return gradle;
  });
