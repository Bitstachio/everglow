import { readFileSync } from "node:fs";
import path from "node:path";

const REPO = path.join(__dirname, "../..");
const API = "api/src/notifications/notification-catalogue.ts";
const APP = "mobile/features/notifications/lib/push.ts";

/** What stands between the brackets of `NOTIFICATION_CHANNELS` in a file. */
const channelsIn = (file: string) =>
  /export const NOTIFICATION_CHANNELS = \[([^\]]*)\]/.exec(readFileSync(path.join(REPO, file), "utf8"))?.[1] ?? "";
const found = (text: string, id: RegExp) => [...text.matchAll(id)].map((match) => match[1]).sort();

// A push to a channel the phone never made comes in Expo's own, which has no name and no switch people know.
test("the app makes the Android channels the API sends to", () => {
  const sentTo = found(channelsIn(API), /"([^"]+)"/g);

  expect(sentTo).toContain("account");
  expect(found(channelsIn(APP), /id: "([^"]+)"/g)).toEqual(sentTo);
});
