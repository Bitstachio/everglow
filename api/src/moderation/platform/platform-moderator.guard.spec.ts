import { ExecutionContext } from "@nestjs/common";
import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PrismaService } from "src/prisma/prisma.service";
import { PlatformModeratorGuard } from "./platform-moderator.guard";

describe("PlatformModeratorGuard", () => {
  const staffId = "11111111-1111-1111-1111-111111111111";
  let prisma: DeepMockProxy<PrismaClient>;
  let guard: PlatformModeratorGuard;

  const contextFor = (user?: { id: string }) =>
    ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as unknown as ExecutionContext;

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
    guard = new PlatformModeratorGuard(prisma as unknown as PrismaService);
  });

  it("lets staff through, reading them from the database", async () => {
    prisma.staff.findFirst.mockResolvedValue({ id: staffId, name: "Jane Doe", role: "MODERATOR" } as never);

    await expect(guard.canActivate(contextFor({ id: staffId }))).resolves.toBe(true);
    expect(prisma.staff.findFirst.mock.calls[0][0]?.where).toEqual({
      id: staffId,
      disabledAt: null,
      role: { in: ["MODERATOR", "ADMIN"] },
    });
  });

  it("refuses anyone who isn't staff, or is disabled, with 403 PLATFORM_MODERATOR_ONLY", async () => {
    prisma.staff.findFirst.mockResolvedValue(null);

    await expect(guard.canActivate(contextFor({ id: staffId }))).rejects.toMatchObject({
      response: { code: "PLATFORM_MODERATOR_ONLY" },
    });
  });

  it("refuses a request with no authenticated user", async () => {
    await expect(guard.canActivate(contextFor())).rejects.toMatchObject({
      response: { code: "PLATFORM_MODERATOR_ONLY" },
    });
    expect(prisma.staff.findFirst).not.toHaveBeenCalled();
  });
});
