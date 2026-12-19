import { AccessLevel, Prisma } from "generated/prisma/client";
import { assertNotLastOrganizer } from "./last-organizer";

describe("assertNotLastOrganizer", () => {
  const eventId = "019f5a8f-6b0e-7c4d-9d2f-0a1b2c3d4e5f";
  const userId = "019f5a8f-1111-7c4d-9d2f-0a1b2c3d4e5f";

  const txWith = (accessLevel: AccessLevel | null, others: number) => ({
    $executeRaw: jest.fn().mockResolvedValue(1),
    eventAccess: {
      findUnique: jest.fn().mockResolvedValue(accessLevel && { accessLevel }),
      count: jest.fn().mockResolvedValue(others),
    },
  });
  const check = (tx: ReturnType<typeof txWith>) =>
    assertNotLastOrganizer(tx as unknown as Prisma.TransactionClient, eventId, userId);

  it("refuses the last organizer", async () => {
    await expect(check(txWith(AccessLevel.ORGANIZER, 0))).rejects.toMatchObject({
      response: { code: "LAST_ORGANIZER" },
    });
  });

  it("lets an organizer go while another remains, not counting accounts being deleted or suspended", async () => {
    const tx = txWith(AccessLevel.ORGANIZER, 1);

    await expect(check(tx)).resolves.toBeUndefined();

    expect(tx.eventAccess.count).toHaveBeenCalledWith({
      where: {
        eventId,
        accessLevel: AccessLevel.ORGANIZER,
        userId: { not: userId },
        user: { suspendedAt: null, deletionStartedAt: null },
      },
    });
  });

  it.each([
    ["a participant", AccessLevel.PARTICIPANT],
    ["someone who is no longer a member", null],
  ])("takes no organizer away with %s", async (_, accessLevel) => {
    await expect(check(txWith(accessLevel, 0))).resolves.toBeUndefined();
  });

  it("reads the role only once it holds the event's lock", async () => {
    const tx = txWith(AccessLevel.PARTICIPANT, 0);

    await check(tx);

    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.eventAccess.findUnique.mock.invocationCallOrder[0],
    );
  });
});
