import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PrismaService } from "src/prisma/prisma.service";
import { AccountLookupService } from "./account-lookup.service";

// What the filters find is in test/db/account-lookup.db.spec.ts, on a real Postgres.
describe("AccountLookupService", () => {
  const moderatorId = "11111111-1111-4111-8111-111111111111";
  const userId = "22222222-2222-4222-8222-222222222222";
  const account = {
    id: userId,
    createdAt: new Date("2026-06-10T12:00:00.000Z"),
    suspendedAt: null,
    deletionStartedAt: null,
    details: { name: "Petra Lund", username: "petra.lund" },
  };
  const logger = { setContext: jest.fn(), info: jest.fn() };
  let prisma: DeepMockProxy<PrismaClient>;
  let service: AccountLookupService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = mockDeep<PrismaClient>();
    prisma.user.findMany.mockResolvedValue([account] as never);
    (prisma.eventAccess.groupBy as jest.Mock).mockResolvedValue([]);
    (prisma.report.groupBy as jest.Mock).mockResolvedValue([]);
    service = new AccountLookupService(prisma as unknown as PrismaService, logger as never);
  });

  describe("search", () => {
    it("logs who looked and what was shown, never the text they searched for", async () => {
      await service.search(moderatorId, { q: "Petra", status: "ACTIVE" });

      expect(logger.info).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith(
        {
          event: "user.listed",
          moderatorId,
          userIds: [userId],
          searchedBy: "username",
          status: "ACTIVE",
          audit: true,
        },
        expect.any(String),
      );
      expect(JSON.stringify(logger.info.mock.calls).toLowerCase()).not.toContain("petra");
    });

    it("logs a search that found nobody too", async () => {
      prisma.user.findMany.mockResolvedValue([]);

      await expect(service.search(moderatorId, { q: userId })).resolves.toEqual({ items: [], nextCursor: null });

      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ event: "user.listed", userIds: [], searchedBy: "id" }),
        expect.any(String),
      );
    });

    it("counts for the whole page at once, not for each account", async () => {
      const accounts = [1, 2, 3].map((n) => ({ ...account, id: userId.replace(/.$/, String(n)) }));
      prisma.user.findMany.mockResolvedValue(accounts as never);

      await service.search(moderatorId, { limit: 3 });

      expect(prisma.eventAccess.groupBy).toHaveBeenCalledTimes(1);
      expect(prisma.report.groupBy).toHaveBeenCalledTimes(1);
    });
  });
});
