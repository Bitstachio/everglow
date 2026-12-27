import { describe, expect, it } from "vitest";
import { jobName, jobStatus, runTime, scheduleOf } from "@/features/measure/jobs";

describe("scheduleOf", () => {
  const winter = Date.parse("2026-12-21T20:00:00Z");
  const summer = Date.parse("2026-07-21T20:00:00Z");

  it.each([
    ["* * * * *", "UTC", "Every minute"],
    ["*/1 * * * *", "UTC", "Every minute"],
    ["*/5 * * * *", "UTC", "Every 5 minutes"],
    ["39 * * * *", "UTC", "Every hour"],
    ["0 04 * * *", "UTC", "Daily, 11 PM"],
    ["30 5 * * *", "UTC", "Daily, 12:30 AM"],
    ["30 0 * * *", "America/Toronto", "Daily, 12:30 AM"],
    ["0 30 0 * * *", "America/Toronto", "Daily, 12:30 AM"],
  ])("reads %s in %s as %s", (cron, timeZone, words) => {
    expect(scheduleOf({ cron, timeZone }, winter)).toBe(words);
  });

  it("follows the clock change", () => {
    expect(scheduleOf({ cron: "0 4 * * *", timeZone: "UTC" }, summer)).toBe("Daily, 12 AM");
    expect(scheduleOf({ cron: "20 0 * * *", timeZone: "America/Toronto" }, summer)).toBe("Daily, 12:20 AM");
  });

  it("shows a schedule it can’t read as it is", () => {
    expect(scheduleOf({ cron: "0 4 * * 1", timeZone: "UTC" }, winter)).toBe("0 4 * * 1");
    expect(scheduleOf({ cron: "0 4 * * *", timeZone: "Asia/Tokyo" }, winter)).toBe("0 4 * * *");
    expect(scheduleOf({ cron: "0,30 * * * *", timeZone: "UTC" }, winter)).toBe("0,30 * * * *");
    expect(scheduleOf({ cron: "*/10 * * * * *", timeZone: "UTC" }, winter)).toBe("*/10 * * * * *");
  });
});

describe("jobStatus", () => {
  it("warns about a job that works again after failing this week", () => {
    expect(jobStatus({ status: "HEALTHY", failuresLast7Days: 2 }).label).toBe("Warning");
    expect(jobStatus({ status: "HEALTHY", failuresLast7Days: 0 }).label).toBe("Healthy");
    expect(jobStatus({ status: "LATE", failuresLast7Days: 2 }).label).toBe("Late");
  });
});

describe("runTime", () => {
  it.each([
    [12, "0.1s"],
    [400, "0.4s"],
    [9960, "10s"],
    [41_000, "41s"],
    [192_000, "3m 12s"],
    [120_000, "2m"],
  ])("writes %i ms as %s", (ms, text) => {
    expect(runTime(ms)).toBe(text);
  });
});

it("shows a job it doesn’t know by its own name", () => {
  expect(jobName("notification.send")).toBe("Send notifications");
  expect(jobName("photo.new_job")).toBe("photo.new_job");
});
