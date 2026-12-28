import {
  calendarDateOf,
  canonicalizeIanaTimeZone,
  galleryClosesAtOnceRestored,
  gallerySchedule,
  isIanaTimeZone,
  parseCalendarDate,
  galleryClosesAtOnceEnded,
} from "./gallery-schedule";

describe("gallery-schedule", () => {
  describe("parseCalendarDate", () => {
    it("refuses a day that does not exist and accepts a leap day", () => {
      expect(parseCalendarDate("2028-02-29")).toBe("2028-02-29");
      expect(parseCalendarDate("2026-02-29")).toBeNull();
      expect(parseCalendarDate("2026-02-30")).toBeNull();
      expect(parseCalendarDate("2026-04-31")).toBeNull();
      expect(parseCalendarDate("2026-13-01")).toBeNull();
    });

    it("refuses a timed or padded string", () => {
      expect(parseCalendarDate("2026-08-15T00:00:00.000Z")).toBeNull();
      expect(parseCalendarDate(" 2026-08-15")).toBeNull();
      expect(parseCalendarDate("2026-08-15 ")).toBeNull();
      expect(parseCalendarDate("2026-8-15")).toBeNull();
    });
  });

  describe("isIanaTimeZone", () => {
    it("accepts a real zone and refuses an unknown or empty one", () => {
      expect(isIanaTimeZone("Europe/Berlin")).toBe(true);
      expect(isIanaTimeZone("America/Argentina/Buenos_Aires")).toBe(true);
      expect(isIanaTimeZone("UTC")).toBe(true);
      expect(isIanaTimeZone("Mars/Olympus_Mons")).toBe(false);
      expect(isIanaTimeZone("")).toBe(false);
      // The service trims before it checks; the check itself does not.
      expect(isIanaTimeZone(" UTC")).toBe(false);
    });

    it("refuses a UTC offset", () => {
      expect(isIanaTimeZone("+05:00")).toBe(false);
      expect(isIanaTimeZone("+05")).toBe(false);
      expect(canonicalizeIanaTimeZone("+05:00")).toBeNull();
    });

    it("resolves wrong letter case and zone aliases to the canonical name", () => {
      expect(canonicalizeIanaTimeZone("europe/berlin")).toBe("Europe/Berlin");
      expect(canonicalizeIanaTimeZone("America/Argentina/Buenos_Aires")).toBe("America/Buenos_Aires");
    });
  });

  describe("calendarDateOf", () => {
    it("reads a stored date as its UTC calendar day", () => {
      // Prisma returns a @db.Date column as midnight UTC.
      expect(calendarDateOf(new Date("2026-08-15T00:00:00.000Z"))).toBe("2026-08-15");
      expect(calendarDateOf(new Date("2026-08-15T23:59:59.999Z"))).toBe("2026-08-15");
    });
  });

  describe("gallerySchedule", () => {
    const now = new Date("2026-10-01T16:00:00.000Z");

    it("keeps whole local days when the window crosses a DST change", () => {
      // Toronto leaves daylight time on 1 Nov 2026: 30 Oct to 1 Nov is 73 hours.
      const autumn = gallerySchedule("2026-10-30", "America/Toronto", 3, now);
      expect(autumn).toEqual({
        galleryOpensAt: new Date("2026-10-30T04:00:00.000Z"), // midnight EDT
        galleryClosesAt: new Date("2026-11-02T04:59:59.999Z"), // end of 1 Nov EST
      });

      // Toronto enters daylight time on 8 Mar 2026: 7 to 9 Mar is 71 hours.
      const spring = gallerySchedule("2026-03-07", "America/Toronto", 3, new Date("2026-01-01T00:00:00.000Z"));
      expect(spring).toEqual({
        galleryOpensAt: new Date("2026-03-07T05:00:00.000Z"), // midnight EST
        galleryClosesAt: new Date("2026-03-10T03:59:59.999Z"), // end of 9 Mar EDT
      });
    });

    it("opens at local midnight in a zone ahead of UTC, on the previous UTC day", () => {
      expect(gallerySchedule("2026-11-14", "Asia/Tokyo", 7, now)).toEqual({
        galleryOpensAt: new Date("2026-11-13T15:00:00.000Z"), // 00:00 on 14 Nov in Tokyo
        galleryClosesAt: new Date("2026-11-20T14:59:59.999Z"), // end of 20 Nov in Tokyo
      });
    });

    it("closes a one-day gallery at the end of its open day", () => {
      expect(gallerySchedule("2026-11-14", "UTC", 1, now)).toEqual({
        galleryOpensAt: new Date("2026-11-14T00:00:00.000Z"),
        galleryClosesAt: new Date("2026-11-14T23:59:59.999Z"),
      });
      // Opened now because the day has started: still closes at the end of today.
      expect(gallerySchedule("2026-10-01", "UTC", 1, now)).toEqual({
        galleryOpensAt: now,
        galleryClosesAt: new Date("2026-10-01T23:59:59.999Z"),
      });
    });

    it("throws on a timezone that is not an IANA zone", () => {
      expect(() => gallerySchedule("2026-11-14", "Mars/Olympus_Mons", 7, now)).toThrow(
        "Invalid event date or timezone: 2026-11-14 / Mars/Olympus_Mons",
      );
    });
  });

  describe("galleryClosesAtOnceEnded", () => {
    const at = (local: string) => new Date(`${local}-04:00`);
    const now = at("2026-07-03T23:30:00");
    const closesAt = (galleryClosesAt: Date | null) =>
      galleryClosesAtOnceEnded({ timezone: "America/Toronto", galleryClosesAt }, now);

    it("keeps the photos until the end of the next day where the event is", () => {
      expect(closesAt(at("2026-07-14T23:59:59.999"))).toEqual(at("2026-07-04T23:59:59.999"));
      expect(closesAt(null)).toEqual(at("2026-07-04T23:59:59.999"));
    });

    it("never keeps them longer than the gallery's own date", () => {
      const tonight = at("2026-07-03T23:59:59.999");
      expect(closesAt(tonight)).toEqual(tonight);
    });
  });

  describe("galleryClosesAtOnceRestored", () => {
    /** Toronto, in summer time: open on 1 July, and until the end of 7 July. */
    const at = (local: string) => new Date(`${local}-04:00`);
    const closes = at("2026-07-07T23:59:59.999");
    const event = {
      timezone: "America/Toronto",
      galleryOpensAt: at("2026-07-01T00:00:00"),
      galleryClosesAt: closes as Date | null,
      suspendedAt: at("2026-07-03T10:00:00") as Date | null,
      deactivatedAt: null as Date | null,
    };

    it.each<[string, string, string]>([
      ["two days and an hour", "2026-07-05T11:00:00", "2026-07-10"],
      ["exactly two days", "2026-07-05T10:00:00", "2026-07-09"],
      ["five minutes", "2026-07-03T10:05:00", "2026-07-08"],
      ["until long after it would have closed", "2026-08-02T09:00:00", "2026-08-06"],
    ])("adds the days lost to a suspension of %s, rounded up", (_, now, day) => {
      expect(galleryClosesAtOnceRestored(event, at(now))).toEqual(at(`${day}T23:59:59.999`));
    });

    it("counts from the opening for a gallery that opened while its event was suspended", () => {
      const early = { ...event, suspendedAt: at("2026-06-01T10:00:00") };

      expect(galleryClosesAtOnceRestored(early, at("2026-07-02T12:00:00"))).toEqual(at("2026-07-09T23:59:59.999"));
      // All seven days, the first one being the day it is restored.
      expect(galleryClosesAtOnceRestored(early, at("2026-07-20T00:00:00"))).toEqual(at("2026-07-26T23:59:59.999"));
    });

    it("always leaves an open gallery, however short the time that was left", () => {
      const lastMinute = { ...event, suspendedAt: at("2026-07-07T23:59:00") };

      expect(galleryClosesAtOnceRestored(lastMinute, at("2026-07-20T23:58:00"))).toEqual(at("2026-07-20T23:59:59.999"));
      expect(galleryClosesAtOnceRestored(lastMinute, at("2026-07-20T23:59:30"))).toEqual(at("2026-07-21T23:59:59.999"));
    });

    it("still closes at the end of a day when the clocks change in between", () => {
      const autumn = {
        ...event,
        galleryOpensAt: new Date("2026-10-29T04:00:00.000Z"),
        galleryClosesAt: new Date("2026-11-01T03:59:59.999Z"),
        suspendedAt: new Date("2026-10-30T16:00:00.000Z"),
      };

      // Noon to noon, three days on the calendar and an hour more on a stopwatch.
      expect(galleryClosesAtOnceRestored(autumn, new Date("2026-11-02T17:00:00.000Z"))).toEqual(
        new Date("2026-11-04T04:59:59.999Z"),
      );
    });

    it.each<[string, Partial<typeof event>]>([
      ["isn't suspended", { suspendedAt: null }],
      ["hasn't opened yet", { galleryOpensAt: at("2026-07-06T00:00:00") }],
      ["had closed before the suspension", { suspendedAt: at("2026-07-08T00:00:00") }],
      ["was closed early before the suspension", { deactivatedAt: at("2026-07-02T10:00:00") }],
      ["was closed early during it", { deactivatedAt: at("2026-07-04T10:00:00") }],
      ["never closes", { galleryClosesAt: null }],
    ])("keeps the date of a gallery that %s", (_, state) => {
      const unchanged = { ...event, ...state };

      expect(galleryClosesAtOnceRestored(unchanged, at("2026-07-05T11:00:00"))).toEqual(unchanged.galleryClosesAt);
    });
  });
});
