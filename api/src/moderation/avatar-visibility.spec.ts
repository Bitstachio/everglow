import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import type { UserWithDetails } from "src/users/users.types";
import { hiddenAvatarUserIds } from "./avatar-visibility";

describe("hiddenAvatarUserIds", () => {
  const viewerId = "11111111-1111-1111-1111-111111111111";
  const memberId = "22222222-2222-2222-2222-222222222222";
  const otherId = "33333333-3333-3333-3333-333333333333";

  const person = (id: string, { avatar = true, suspended = false } = {}) =>
    ({
      id,
      suspendedAt: suspended ? new Date("2026-12-01T00:00:00Z") : null,
      details: { avatarS3Key: avatar ? `avatars/${id}/1` : null },
    }) as unknown as UserWithDetails;

  let prisma: DeepMockProxy<PrismaClient>;

  beforeEach(() => {
    prisma = mockDeep<PrismaClient>();
    prisma.report.findMany.mockResolvedValue([]);
  });

  it("hides the picture of a person with an open report only the platform handles, filed when they had one", async () => {
    prisma.report.findMany.mockResolvedValue([{ reportedUserId: memberId }] as never);

    await expect(hiddenAvatarUserIds(prisma, viewerId, [person(memberId), person(otherId)])).resolves.toEqual(
      new Set([memberId]),
    );

    expect(prisma.report.findMany).toHaveBeenCalledWith({
      where: {
        reportedUserId: { in: [memberId, otherId] },
        targetType: "MEMBER",
        status: "OPEN",
        reason: { in: ["CHILD_SAFETY", "NON_CONSENSUAL_INTIMATE_IMAGE"] },
        evidence: { is: { objectS3Key: { not: null } } },
      },
      select: { reportedUserId: true },
    });
  });

  it("hides a suspended person's picture without asking for reports", async () => {
    const suspended = person(memberId, { suspended: true });

    await expect(hiddenAvatarUserIds(prisma, viewerId, [suspended])).resolves.toEqual(new Set([memberId]));

    expect(prisma.report.findMany).not.toHaveBeenCalled();
  });

  it("never hides the viewer's own picture from them", async () => {
    prisma.report.findMany.mockResolvedValue([{ reportedUserId: viewerId }] as never);

    await expect(hiddenAvatarUserIds(prisma, viewerId, [person(viewerId)])).resolves.toEqual(new Set());

    expect(prisma.report.findMany).not.toHaveBeenCalled();
  });

  it("asks nothing about people without a picture", async () => {
    await expect(hiddenAvatarUserIds(prisma, viewerId, [person(memberId, { avatar: false })])).resolves.toEqual(
      new Set(),
    );

    expect(prisma.report.findMany).not.toHaveBeenCalled();
  });
});
