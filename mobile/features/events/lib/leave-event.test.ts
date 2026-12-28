import { buildParticipant } from "../testing/fixtures";
import { asksAboutPhotos, knownPhotoCount, leaveMenuState } from "./leave-event";

describe("knownPhotoCount", () => {
  const data = [buildParticipant({ userId: "ada", photoCount: 3 }), buildParticipant({ userId: "ben", photoCount: 0 })];

  test("reads the people list", () => {
    expect(knownPhotoCount({ data, isError: false }, "ada")).toBe(3);
    expect(knownPhotoCount({ data, isError: false }, "ben")).toBe(0);
  });

  test("is unknown without a list, after a reload that failed, and for someone who isn't on it", () => {
    expect(knownPhotoCount({ data: undefined, isError: false }, "ada")).toBeNull();
    expect(knownPhotoCount({ data, isError: true }, "ben")).toBeNull();
    expect(knownPhotoCount({ data, isError: false }, "cleo")).toBeNull();
  });
});

describe("asksAboutPhotos", () => {
  test("asks only when the gallery is open and they added frames", () => {
    expect(asksAboutPhotos(3, false)).toBe(true);
    expect(asksAboutPhotos(0, false)).toBe(false);
    expect(asksAboutPhotos(3, true)).toBe(false);
  });

  test("asks when nobody knows the count, but not once the event has closed", () => {
    expect(asksAboutPhotos(null, false)).toBe(true);
    expect(asksAboutPhotos(null, true)).toBe(false);
  });
});

describe("leaveMenuState", () => {
  test.each([
    ["participant", 1, 1],
    ["viewer", 1, 5],
    ["participant", 0, 0],
  ] as const)("non-organizers can leave (role %s, organizers %i, members %i)", (role, organizerCount, memberCount) => {
    expect(leaveMenuState({ role, organizerCount, memberCount })).toBe("ready");
  });

  test("a co-organizer can leave", () => {
    expect(leaveMenuState({ role: "organizer", organizerCount: 2, memberCount: 5 })).toBe("ready");
  });

  test("the last organizer alone has no Leave", () => {
    expect(leaveMenuState({ role: "organizer", organizerCount: 1, memberCount: 1 })).toBe("hidden");
  });

  test("until the people list has loaded, an organizer with others can try to leave", () => {
    expect(leaveMenuState({ role: "organizer", organizerCount: 0, memberCount: 2 })).toBe("ready");
    expect(leaveMenuState({ role: "organizer", organizerCount: 0, memberCount: 0 })).toBe("ready");
    expect(leaveMenuState({ role: "organizer", organizerCount: 0, memberCount: 1 })).toBe("hidden");
  });

  test("the last organizer with other members is told to promote first", () => {
    expect(leaveMenuState({ role: "organizer", organizerCount: 1, memberCount: 2 })).toBe("needOrganizer");
    expect(leaveMenuState({ role: "organizer", organizerCount: 1, memberCount: 24 })).toBe("needOrganizer");
  });
});
