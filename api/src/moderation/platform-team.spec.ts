import { PlatformRole } from "generated/prisma/client";
import { isOnPlatformTeam, PLATFORM_TEAM } from "./platform-team";

describe("the platform team", () => {
  it.each([PlatformRole.MODERATOR, PlatformRole.ADMIN])("has %s on it", (role) => {
    expect(isOnPlatformTeam(role)).toBe(true);
  });

  it.each([null, undefined])("leaves out an account whose role is %s", (role) => {
    expect(isOnPlatformTeam(role)).toBe(false);
  });

  // A role this release doesn't know, added to the database by a later one.
  it("leaves out a role it doesn't know", () => {
    expect(isOnPlatformTeam("SUPPORT" as PlatformRole)).toBe(false);
  });

  it("filters accounts by the same roles", () => {
    expect(PLATFORM_TEAM).toEqual({ platformRole: { in: ["MODERATOR", "ADMIN"] } });
  });
});
