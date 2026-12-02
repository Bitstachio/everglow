import { asksAboutPhotos, leaveMenuState } from "./leave-event";

describe("asksAboutPhotos", () => {
  test("asks only when the gallery is open and they added frames", () => {
    expect(asksAboutPhotos(3, false)).toBe(true);
    expect(asksAboutPhotos(0, false)).toBe(false);
    expect(asksAboutPhotos(3, true)).toBe(false);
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

  test("an empty roll call still counts the calling organizer as alone", () => {
    expect(leaveMenuState({ role: "organizer", organizerCount: 0, memberCount: 0 })).toBe("hidden");
  });

  test("the last organizer with other members is told to promote first", () => {
    expect(leaveMenuState({ role: "organizer", organizerCount: 1, memberCount: 2 })).toBe("needOrganizer");
    expect(leaveMenuState({ role: "organizer", organizerCount: 1, memberCount: 24 })).toBe("needOrganizer");
  });
});
