import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { hashProviderSub } from "src/users/deleted-provider-sub";
import {
  findAccountIdsOf,
  findTeamAccountIds,
  findWorkingModerator,
  findWorkingModeratorIds,
  isTeamAccount,
} from "./platform-team";

// test/db/staff-accounts.db.spec.ts asks the same of a real database.
describe("the platform team", () => {
  const working = { disabledAt: null, role: { in: ["MODERATOR", "ADMIN"] } };
  const providerSub = "google-oauth2|1";
  const staff = { id: "staff-1", name: "Alex Smith", role: "ADMIN" };
  let prisma: DeepMockProxy<PrismaClient>;

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
  });

  it("is the staff with one of its roles who aren't disabled", async () => {
    prisma.staff.findFirst.mockResolvedValue(staff as never);
    prisma.staff.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }] as never);

    await expect(findWorkingModerator(prisma, { providerSub })).resolves.toEqual(staff);
    await expect(findWorkingModeratorIds(prisma)).resolves.toEqual(["a", "b"]);
    expect(prisma.staff.findFirst.mock.calls[0][0]?.where).toEqual({ ...working, providerSub });
    expect(prisma.staff.findMany.mock.calls[0][0]?.where).toEqual(working);
  });

  describe("findAccountIdsOf", () => {
    beforeEach(() => {
      prisma.staff.findUniqueOrThrow.mockResolvedValue({ providerSub } as never);
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.deletedProviderSub.findUnique.mockResolvedValue(null);
    });

    it("is the account with the same sign-in, and the one deleted before it", async () => {
      prisma.user.findUnique.mockResolvedValue({ id: "now" } as never);
      prisma.deletedProviderSub.findUnique.mockResolvedValue({ formerUserId: "before" } as never);

      await expect(findAccountIdsOf(prisma, "staff-1")).resolves.toEqual(["now", "before"]);
      expect(prisma.user.findUnique.mock.calls[0][0].where).toEqual({ providerSub });
      expect(prisma.deletedProviderSub.findUnique.mock.calls[0][0].where).toEqual({
        providerSubHash: hashProviderSub(providerSub),
      });
    });

    it("is none for someone who doesn't use the app", async () => {
      await expect(findAccountIdsOf(prisma, "staff-1")).resolves.toEqual([]);
    });
  });

  it("asks for nobody's account when there is no team", async () => {
    prisma.staff.findMany.mockResolvedValue([]);

    await expect(findTeamAccountIds(prisma)).resolves.toEqual([]);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it.each([
    [true, staff],
    [false, null],
  ])("says %s for an account whose sign-in finds %j", async (isTheirs, found) => {
    prisma.staff.findFirst.mockResolvedValue(found as never);

    await expect(isTeamAccount(prisma, providerSub)).resolves.toBe(isTheirs);
  });
});
