import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PrismaService } from "src/prisma/prisma.service";
import { PlatformAccountService } from "./platform-account.service";

describe("PlatformAccountService", () => {
  const id = "11111111-1111-1111-1111-111111111111";
  let prisma: DeepMockProxy<PrismaClient>;
  let service: PlatformAccountService;

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
    service = new PlatformAccountService(prisma as unknown as PrismaService);
  });

  it.each(["MODERATOR", "ADMIN"])("answers with the account and its role, for a platform %s", async (platformRole) => {
    const details = { name: "Jane Doe", username: "jane.doe" };
    prisma.user.findUnique.mockResolvedValue({ id, platformRole, details } as never);

    await expect(service.getById(id)).resolves.toEqual({ id, ...details, role: platformRole });
  });

  it("answers with no name for an account that isn't onboarded yet", async () => {
    prisma.user.findUnique.mockResolvedValue({ id, platformRole: "ADMIN", details: null } as never);

    await expect(service.getById(id)).resolves.toEqual({ id, name: null, username: null, role: "ADMIN" });
  });

  it.each([
    ["whose role was revoked since the guard", { id, platformRole: null, details: null }],
    ["that was deleted since the guard", null],
  ])("refuses an account %s", async (_case, account) => {
    prisma.user.findUnique.mockResolvedValue(account as never);

    await expect(service.getById(id)).rejects.toMatchObject({ response: { code: "PLATFORM_MODERATOR_ONLY" } });
  });
});
