import { lastFullDays } from "./reporting-day";

describe("lastFullDays", () => {
  it("is yesterday in Toronto, which is behind UTC", () => {
    // 23:30 on the 20th in Toronto, then 00:20 on the 21st.
    expect(lastFullDays(new Date("2026-12-21T04:30:00Z"), 1)).toEqual(["2026-12-19"]);
    expect(lastFullDays(new Date("2026-12-21T05:20:00Z"), 1)).toEqual(["2026-12-20"]);
  });

  it("goes back a calendar day at a time, newest first", () => {
    expect(lastFullDays(new Date("2026-03-02T05:20:00Z"), 3)).toEqual(["2026-03-01", "2026-02-28", "2026-02-27"]);
  });

  it.each([
    ["23-hour", "2026-03-09T04:20:00Z", ["2026-03-08", "2026-03-07"]],
    ["25-hour", "2026-11-02T05:20:00Z", ["2026-11-01", "2026-10-31"]],
  ])("counts a %s day as one day", (_, now, days) => {
    expect(lastFullDays(new Date(now), 2)).toEqual(days);
  });
});
