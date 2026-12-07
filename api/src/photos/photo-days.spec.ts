import { countByCalendarDay } from "./photo-days";

const at = (iso: string) => ({ createdAt: new Date(iso) });

describe("countByCalendarDay", () => {
  it("counts photos per calendar day, newest day first, leaving out days without photos", () => {
    const photos = [
      at("2026-12-01T10:00:00.000Z"),
      at("2026-12-05T08:00:00.000Z"),
      at("2026-12-01T23:59:59.999Z"),
      at("2026-12-05T09:00:00.000Z"),
      at("2026-12-05T10:00:00.000Z"),
    ];

    expect(countByCalendarDay(photos, "UTC")).toEqual([
      { date: "2026-12-05", count: 3 },
      { date: "2026-12-01", count: 2 },
    ]);
  });

  it("puts each photo on the day it was taken in the given zone, not in UTC", () => {
    // 03:30 UTC on the 6th is still the evening of the 5th in Toronto (UTC−5 in December).
    const photos = [at("2026-12-06T03:30:00.000Z"), at("2026-12-06T05:00:00.000Z")];

    expect(countByCalendarDay(photos, "America/Toronto")).toEqual([
      { date: "2026-12-06", count: 1 },
      { date: "2026-12-05", count: 1 },
    ]);
    expect(countByCalendarDay(photos, "UTC")).toEqual([{ date: "2026-12-06", count: 2 }]);
  });

  it("splits days at local midnight across a daylight-saving change", () => {
    // Toronto moves from UTC−4 to UTC−5 at 06:00 UTC on 1 Nov 2026, so 1 Nov runs 04:00 UTC to 05:00 UTC the next day.
    const photos = [
      at("2026-11-01T03:59:59.999Z"),
      at("2026-11-01T04:00:00.000Z"),
      at("2026-11-02T04:59:59.999Z"),
      at("2026-11-02T05:00:00.000Z"),
    ];

    expect(countByCalendarDay(photos, "America/Toronto")).toEqual([
      { date: "2026-11-02", count: 1 },
      { date: "2026-11-01", count: 2 },
      { date: "2026-10-31", count: 1 },
    ]);
  });

  it("returns no days for no photos", () => {
    expect(countByCalendarDay([], "Asia/Tokyo")).toEqual([]);
  });
});
