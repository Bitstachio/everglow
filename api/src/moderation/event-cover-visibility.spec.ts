import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { hiddenEventCoverIds } from "./event-cover-visibility";

describe("hiddenEventCoverIds", () => {
  const viewerId = "11111111-1111-1111-1111-111111111111";
  const eventId = "66666666-6666-6666-6666-666666666666";

  let prisma: DeepMockProxy<PrismaClient>;

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
  });

  it("hides the cover from an organizer who reported the event themselves", async () => {
    // Not a severe reason: only the viewer's own report puts this one in the result.
    prisma.report.findMany.mockResolvedValue([{ eventId, reporterId: viewerId, reason: "SPAM" }] as never);
    prisma.eventAccess.findMany.mockResolvedValue([{ eventId }] as never);

    await expect(hiddenEventCoverIds(prisma, viewerId, [eventId])).resolves.toEqual(new Set([eventId]));
  });

  it("asks for no organizer roles when no report matched", async () => {
    prisma.report.findMany.mockResolvedValue([]);

    await expect(hiddenEventCoverIds(prisma, viewerId, [eventId])).resolves.toEqual(new Set());

    expect(prisma.eventAccess.findMany).not.toHaveBeenCalled();
  });
});
