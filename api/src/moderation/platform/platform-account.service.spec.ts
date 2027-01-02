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

  it.each(["MODERATOR", "ADMIN"])("answers with the staff member and their role, for a platform %s", async (role) => {
    prisma.staff.findFirst.mockResolvedValue({ id, name: "Jane Doe", role } as never);

    await expect(service.getById(id)).resolves.toEqual({ id, name: "Jane Doe", username: null, role });
  });

  it("refuses someone disabled since the guard", async () => {
    prisma.staff.findFirst.mockResolvedValue(null);

    await expect(service.getById(id)).rejects.toMatchObject({ response: { code: "PLATFORM_MODERATOR_ONLY" } });
  });
});
