import { ACCOUNT_PLAN_LIMITS, galleryStateOf } from "./plans.constants";
import { gallerySchedule } from "./gallery-schedule";

describe("plans", () => {
  describe("ACCOUNT_PLAN_LIMITS", () => {
    it("lets a free account run 2 active events (docs/event-quotas.md)", () => {
      expect(ACCOUNT_PLAN_LIMITS.FREE).toEqual({ maxActiveEvents: 2 });
    });
  });

  describe("gallerySchedule", () => {
    const zone = "America/Toronto";
    const now = new Date("2026-10-01T16:00:00.000Z"); // 12:00 in Toronto (EDT)

    it("opens on a future calendar day and closes at the end of day N (open day is day 1)", () => {
      expect(gallerySchedule("2026-11-14", zone, 7, now)).toEqual({
        galleryOpensAt: new Date("2026-11-14T05:00:00.000Z"), // start of 14 Nov EST
        galleryClosesAt: new Date("2026-11-21T04:59:59.999Z"), // end of 20 Nov EST
      });
    });

    it("opens a past date now and still gives N full local days from the open day", () => {
      const schedule = gallerySchedule("2026-08-15", zone, 30, now);
      expect(schedule.galleryOpensAt).toEqual(now);
      // Open day 1 Oct → last day 30 Oct → end of 30 Oct EDT
      expect(schedule.galleryClosesAt).toEqual(new Date("2026-10-31T03:59:59.999Z"));
    });

    it("never closes a gallery on a plan without a length", () => {
      expect(gallerySchedule("2026-11-14", zone, null, now)).toEqual({
        galleryOpensAt: new Date("2026-11-14T05:00:00.000Z"),
        galleryClosesAt: null,
      });
    });
  });

  describe("galleryStateOf", () => {
    const now = new Date("2026-10-31T18:00:00.000Z");
    const opened = new Date("2026-10-01T18:00:00.000Z");

    it("is UPCOMING before the gallery opens", () => {
      const event = { galleryOpensAt: new Date(now.getTime() + 1), galleryClosesAt: null, galleryClosedAt: null };

      expect(galleryStateOf(event, now)).toBe("UPCOMING");
    });

    it("is OPEN from the open time until the close time", () => {
      expect(galleryStateOf({ galleryOpensAt: now, galleryClosesAt: null, galleryClosedAt: null }, now)).toBe("OPEN");
      expect(
        galleryStateOf(
          { galleryOpensAt: opened, galleryClosesAt: new Date(now.getTime() + 1), galleryClosedAt: null },
          now,
        ),
      ).toBe("OPEN");
    });

    it("is CLOSED from the close time on, before the close job has run", () => {
      expect(galleryStateOf({ galleryOpensAt: opened, galleryClosesAt: now, galleryClosedAt: null }, now)).toBe(
        "CLOSED",
      );
    });

    it("is CLOSED once the close job has run, even before the close time", () => {
      const event = { galleryOpensAt: opened, galleryClosesAt: new Date(now.getTime() + 1), galleryClosedAt: now };

      expect(galleryStateOf(event, now)).toBe("CLOSED");
    });

    it("stays OPEN on a plan that never closes", () => {
      expect(galleryStateOf({ galleryOpensAt: opened, galleryClosesAt: null, galleryClosedAt: null }, now)).toBe(
        "OPEN",
      );
    });
  });
});
