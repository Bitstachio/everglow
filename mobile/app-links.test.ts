import app from "./app.json";
import { AUTH0_CUSTOM_SCHEME } from "./lib/env";

/** Every link filter the Android app declares for itself. */
const filters = app.expo.android.intentFilters.flatMap(({ data }) => data);

// The Auth0 config plugin takes a filter without a host out of the Android manifest,
// `scheme` in app.json included, so a link opens the app only if its host is named.
test.each(["join", "invite", "events", "design-kit"])("everglowmobile://%s opens the app on Android", (host) => {
  expect(filters).toContainEqual({ scheme: AUTH0_CUSTOM_SCHEME, host });
});
