import notificationsConfig from "./notifications.config";
import {
  DEFAULT_NOTIFICATION_DEVICE_STALE_DAYS,
  DEFAULT_NOTIFICATION_MAX_ATTEMPTS,
  DEFAULT_NOTIFICATION_REPORT_FIRST_WAIT_MINUTES,
  DEFAULT_NOTIFICATION_REPORT_MAX_WAIT_MINUTES,
  DEFAULT_NOTIFICATION_RETENTION_DAYS,
} from "src/notifications/notifications.constants";

describe("notificationsConfig", () => {
  const MANAGED_VARS = [
    "NOTIFICATIONS_SENDER_ENABLED",
    "EXPO_ACCESS_TOKEN",
    "NOTIFICATION_MAX_ATTEMPTS",
    "NOTIFICATION_RETENTION_DAYS",
    "NOTIFICATION_DEVICE_STALE_DAYS",
    "NOTIFICATION_REPORT_FIRST_WAIT_MINUTES",
    "NOTIFICATION_REPORT_MAX_WAIT_MINUTES",
    "NOTIFICATION_NEW_PHOTOS_ENABLED",
    "NOTIFICATION_NEW_PHOTOS_HOUR",
  ] as const;
  const original = new Map(MANAGED_VARS.map((name) => [name, process.env[name]]));

  beforeEach(() => {
    for (const name of MANAGED_VARS) delete process.env[name];
  });

  afterAll(() => {
    for (const [name, value] of original) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it.each([
    [undefined, true],
    ["true", true],
    ["no", true],
    ["false", false],
  ])("tells people about new photos unless it is switched off: %p", (value, enabled) => {
    if (value !== undefined) process.env.NOTIFICATION_NEW_PHOTOS_ENABLED = value;
    expect(notificationsConfig().newPhotosEnabled).toBe(enabled);
  });

  // The sender holds pushes from 21:00 until 09:00.
  it.each([
    [undefined, 12],
    ["9", 9],
    ["19", 19],
    ["8", 12],
    ["20", 12],
    ["noon", 12],
  ])("takes an hour of the day for new photos, or noon: %p", (value, hour) => {
    if (value !== undefined) process.env.NOTIFICATION_NEW_PHOTOS_HOUR = value;
    expect(notificationsConfig().newPhotosHour).toBe(hour);
  });

  describe("senderEnabled", () => {
    // It only reaches phones registered in this database, so it is on unless
    // the environment says exactly "false".
    it("is on by default", () => {
      expect(notificationsConfig().senderEnabled).toBe(true);
    });

    it("is off for exactly false", () => {
      process.env.NOTIFICATIONS_SENDER_ENABLED = "false";

      expect(notificationsConfig().senderEnabled).toBe(false);
    });

    it.each(["true", "0", "no", "FALSE", ""])("stays on for %p", (value) => {
      process.env.NOTIFICATIONS_SENDER_ENABLED = value;

      expect(notificationsConfig().senderEnabled).toBe(true);
    });
  });

  describe("expoAccessToken", () => {
    it("is undefined when unset or empty", () => {
      expect(notificationsConfig().expoAccessToken).toBeUndefined();
      process.env.EXPO_ACCESS_TOKEN = "";
      expect(notificationsConfig().expoAccessToken).toBeUndefined();
    });

    it("reads a set token", () => {
      process.env.EXPO_ACCESS_TOKEN = "token-value";

      expect(notificationsConfig().expoAccessToken).toBe("token-value");
    });
  });

  describe("bounds", () => {
    it("falls back to the defaults when unset", () => {
      const config = notificationsConfig();

      expect(config.maxAttempts).toBe(DEFAULT_NOTIFICATION_MAX_ATTEMPTS);
      expect(config.retentionDays).toBe(DEFAULT_NOTIFICATION_RETENTION_DAYS);
      expect(config.deviceStaleDays).toBe(DEFAULT_NOTIFICATION_DEVICE_STALE_DAYS);
    });

    it("reads valid overrides", () => {
      process.env.NOTIFICATION_MAX_ATTEMPTS = "3";
      process.env.NOTIFICATION_RETENTION_DAYS = "30";
      process.env.NOTIFICATION_DEVICE_STALE_DAYS = "60";

      const config = notificationsConfig();

      expect(config.maxAttempts).toBe(3);
      expect(config.retentionDays).toBe(30);
      expect(config.deviceStaleDays).toBe(60);
    });

    it.each(["0", "-1", "1.5", "abc", " "])("ignores the invalid value %p", (value) => {
      process.env.NOTIFICATION_MAX_ATTEMPTS = value;
      process.env.NOTIFICATION_RETENTION_DAYS = value;
      process.env.NOTIFICATION_DEVICE_STALE_DAYS = value;

      const config = notificationsConfig();

      expect(config.maxAttempts).toBe(DEFAULT_NOTIFICATION_MAX_ATTEMPTS);
      expect(config.retentionDays).toBe(DEFAULT_NOTIFICATION_RETENTION_DAYS);
      expect(config.deviceStaleDays).toBe(DEFAULT_NOTIFICATION_DEVICE_STALE_DAYS);
    });
  });

  describe("the waits between report pushes", () => {
    const set = (first?: string, max?: string) => {
      if (first !== undefined) process.env.NOTIFICATION_REPORT_FIRST_WAIT_MINUTES = first;
      if (max !== undefined) process.env.NOTIFICATION_REPORT_MAX_WAIT_MINUTES = max;
      const { reportFirstWaitMinutes, reportMaxWaitMinutes } = notificationsConfig();
      return [reportFirstWaitMinutes, reportMaxWaitMinutes];
    };
    const defaults = [DEFAULT_NOTIFICATION_REPORT_FIRST_WAIT_MINUTES, DEFAULT_NOTIFICATION_REPORT_MAX_WAIT_MINUTES];

    it("are 5 and 60 minutes when unset", () => {
      expect(set()).toEqual([5, 60]);
    });

    it.each([
      ["10", "30"],
      ["15", "15"],
    ])("read first %p and maximum %p", (first, max) => {
      expect(set(first, max)).toEqual([Number(first), Number(max)]);
    });

    it.each(["0", "-1", "1.5", "abc", " "])("ignore the invalid value %p", (value) => {
      expect(set(value, value)).toEqual(defaults);
    });

    it.each([
      ["61", undefined],
      [undefined, "4"],
      ["30", "20"],
    ])("refuse to boot with first %p above maximum %p", (first, max) => {
      expect(() => set(first, max)).toThrow(/NOTIFICATION_REPORT_FIRST_WAIT_MINUTES .* must not be more than/);
    });
  });
});
