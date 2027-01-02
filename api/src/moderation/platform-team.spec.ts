import { PlatformRole, PrismaClient } from "generated/prisma/client";
import { mockDeep } from "jest-mock-extended";
import { findTeamAccountIds, findWorkingModeratorIds, isOnPlatformTeam } from "./platform-team";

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

  it.each([
    ["findTeamAccountIds", findTeamAccountIds],
    ["findWorkingModeratorIds", findWorkingModeratorIds],
  ])("filters accounts by the same roles in %s", async (_name, find) => {
    const prisma = mockDeep<PrismaClient>();
    prisma.user.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }] as never);

    await expect(find(prisma)).resolves.toEqual(["a", "b"]);
    const [args] = prisma.user.findMany.mock.calls[0];
    expect(args?.where).toMatchObject({ platformRole: { in: ["MODERATOR", "ADMIN"] }, deletionStartedAt: null });
  });
});
