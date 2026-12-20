import { clockFields, isKnownTimeZone, timeZonePlace } from "@/lib/time-zone";
import { eventTimeZones } from "./event-time-zones";

const allZones = (current: string, phone: string) => Object.values(eventTimeZones(current, phone)).flat();

test("starts with the event's place and the phone's, and lists each once", () => {
  const { first, northAmerica } = eventTimeZones("America/Vancouver", "America/Toronto");
  const zones = allZones("America/Vancouver", "Europe/London");

  expect(first).toEqual(["America/Vancouver", "America/Toronto"]);
  expect(northAmerica.slice(0, 2)).toEqual(["America/St_Johns", "America/Halifax"]);
  expect(new Set(zones).size).toBe(zones.length);
});

test("places elsewhere are in the order of their names", () => {
  const places = eventTimeZones("America/Toronto", "America/Toronto").elsewhere.map(timeZonePlace);

  expect(places).toEqual([...places].sort((a, b) => a.localeCompare(b, "en")));
});

test("keeps a place that is not on the list, the event's even when the phone doesn't know it", () => {
  expect(eventTimeZones("America/Moncton", "America/Iqaluit").first).toEqual(["America/Moncton", "America/Iqaluit"]);
  expect(allZones("Mars/Olympus_Mons", "Mars/Base_Camp")).toContain("Mars/Olympus_Mons");
  expect(allZones("Mars/Olympus_Mons", "Mars/Base_Camp")).not.toContain("Mars/Base_Camp");
});

test("every place is a real zone with a name of its own", () => {
  const zones = allZones("America/Toronto", "America/Toronto");

  expect(zones.filter((zone) => !isKnownTimeZone(zone))).toEqual([]);
  expect(new Set(zones.map(timeZonePlace)).size).toBe(zones.length);
});

test("every clock in Canada and the United States is on the list", () => {
  const offsets = (zones: string[], iso: string) =>
    new Set(
      zones.map((zone) => {
        const { day, hour, minute } = clockFields(new Date(iso), zone);
        return (day * 24 + hour) * 60 + minute;
      }),
    );
  const listed = allZones("America/Toronto", "America/Toronto");
  const elsewhere = ["America/Moncton", "America/Boise", "America/Detroit", "America/Iqaluit"];

  for (const iso of ["2026-01-15T18:00:00.000Z", "2026-07-15T18:00:00.000Z"]) {
    const known = offsets(listed, iso);
    for (const offset of offsets(elsewhere, iso)) expect(known).toContain(offset);
  }
});
