import { registerAs } from "@nestjs/config";
import { parseIntegerEnv } from "src/common/utils/env.utils";
import {
  DEFAULT_NEW_PHOTOS_HOUR,
  DEFAULT_NOTIFICATION_DEVICE_STALE_DAYS,
  DEFAULT_NOTIFICATION_MAX_ATTEMPTS,
  DEFAULT_NOTIFICATION_REPORT_FIRST_WAIT_MINUTES,
  DEFAULT_NOTIFICATION_REPORT_MAX_WAIT_MINUTES,
  DEFAULT_NOTIFICATION_RETENTION_DAYS,
  NEW_PHOTOS_HOURS,
} from "src/notifications/notifications.constants";
import { GALLERY_NOTICE_FROM_HOUR, GALLERY_NOTICE_UNTIL_HOUR } from "src/plans/gallery-notice-hours";

/** The default for an hour in which the sender would hold the push for the next morning. */
const newPhotosHour = (): number => {
  const hour = parseIntegerEnv(
    process.env.NOTIFICATION_NEW_PHOTOS_HOUR,
    DEFAULT_NEW_PHOTOS_HOUR,
    GALLERY_NOTICE_FROM_HOUR,
  );
  return hour + NEW_PHOTOS_HOURS <= GALLERY_NOTICE_UNTIL_HOUR ? hour : DEFAULT_NEW_PHOTOS_HOUR;
};

/** The waits between pushes about an event's reports. A first wait above the maximum contradicts itself: refuse to boot. */
const reportWaits = () => {
  const reportFirstWaitMinutes = parseIntegerEnv(
    process.env.NOTIFICATION_REPORT_FIRST_WAIT_MINUTES,
    DEFAULT_NOTIFICATION_REPORT_FIRST_WAIT_MINUTES,
    1,
  );
  const reportMaxWaitMinutes = parseIntegerEnv(
    process.env.NOTIFICATION_REPORT_MAX_WAIT_MINUTES,
    DEFAULT_NOTIFICATION_REPORT_MAX_WAIT_MINUTES,
    1,
  );
  if (reportFirstWaitMinutes > reportMaxWaitMinutes) {
    throw new Error(
      `Invalid API env: NOTIFICATION_REPORT_FIRST_WAIT_MINUTES (${reportFirstWaitMinutes}) must not be more than ` +
        `NOTIFICATION_REPORT_MAX_WAIT_MINUTES (${reportMaxWaitMinutes})`,
    );
  }
  return { reportFirstWaitMinutes, reportMaxWaitMinutes };
};

export default registerAs("notifications", () => ({
  // On unless switched off. It only sends to phones registered in this
  // database, so a local or compose API reaches the developer's own phone
  // and nobody else's. Off, notifications queue up and nothing is sent.
  senderEnabled: process.env.NOTIFICATIONS_SENDER_ENABLED !== "false",
  // Required by Expo once "enhanced push security" is on for the project.
  // A secret: deploy config only, never the repo.
  expoAccessToken: process.env.EXPO_ACCESS_TOKEN || undefined,
  maxAttempts: parseIntegerEnv(process.env.NOTIFICATION_MAX_ATTEMPTS, DEFAULT_NOTIFICATION_MAX_ATTEMPTS, 1),
  retentionDays: parseIntegerEnv(process.env.NOTIFICATION_RETENTION_DAYS, DEFAULT_NOTIFICATION_RETENTION_DAYS, 1),
  deviceStaleDays: parseIntegerEnv(
    process.env.NOTIFICATION_DEVICE_STALE_DAYS,
    DEFAULT_NOTIFICATION_DEVICE_STALE_DAYS,
    1,
  ),
  ...reportWaits(),
  // On unless switched off.
  newPhotosEnabled: process.env.NOTIFICATION_NEW_PHOTOS_ENABLED !== "false",
  newPhotosHour: newPhotosHour(),
}));
