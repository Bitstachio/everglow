import { reportingDay } from "./reporting-day";

describe("reportingDay", () => {
  it.each([
    ["the last minute of a winter day", "2026-12-22T04:59:59.999Z", "2026-12-21"],
    ["midnight in winter, five hours behind UTC", "2026-12-22T05:00:00.000Z", "2026-12-22"],
    ["midnight in summer, four hours behind UTC", "2026-07-02T04:00:00.000Z", "2026-07-02"],
    ["the last minute of a summer day", "2026-07-02T03:59:59.999Z", "2026-07-01"],
  ])("changes day at midnight in Toronto: %s", (_, at, day) => {
    expect(reportingDay(new Date(at))).toBe(day);
  });
});
