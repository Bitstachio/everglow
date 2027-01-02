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
// The app may have one more: a new channel goes into the app first, so phones have made it before the API uses it.
test("the app makes every Android channel the API sends to", () => {
  const sentTo = found(channelsIn(API), /"([^"]+)"/g);

  expect(sentTo).toContain("account");
  expect(found(channelsIn(APP), /id: "([^"]+)"/g)).toEqual(expect.arrayContaining(sentTo));
});
