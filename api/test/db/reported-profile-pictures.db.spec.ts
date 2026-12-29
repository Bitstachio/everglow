/**
 * Reports about a person's profile picture against a real Postgres
 * (docs/moderation.md §5): who sees the picture meanwhile, and which decisions
 * leave the report for its own verdict. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db reported-profile-pictures
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own users and events and deletes them afterwards. S3 and the
 * logger are stubs.
 */
import { AccessLevel, PlatformRole, Prisma, ReportReason, ReportStatus } from "generated/prisma/client";
import { hiddenAvatarUserIds } from "src/moderation/avatar-visibility";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { userWithDetailsInclude } from "src/users/users.types";
import { addMember, cleanUp, createEvent, createUser, describeDbSuite, newClient, quietLogger } from "./helpers";

const SUB_PREFIX = "dbtest|profile-pictures|";

describeDbSuite("reported profile pictures")("reports about a profile picture against Postgres", () => {
  const prisma = newClient();
  const eventIds: string[] = [];
  const reportIds: string[] = [];
  let eventId: string;
  let viewerId: string;
  let memberId: string;

  const enforcement = new PlatformEnforcementService(
    prisma as never,
    { deleteObject: jest.fn() } as never,
    {
      preserveBeforeDelete: (keys: string[]) => Promise.resolve({ deletable: keys, retained: [] }),
      discardImages: () => Promise.resolve(),
    } as never,
    { purgeObjects: jest.fn() } as never,
    quietLogger() as never,
  );

  const pictureOf = (userId: string) => `avatars/${userId}/1`;
  const report = async (
    reason: ReportReason,
    {
      picture = pictureOf(memberId),
      ...data
    }: Partial<Prisma.ReportUncheckedCreateInput> & { picture?: string | null } = {},
  ) => {
    const { id } = await prisma.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        targetType: "MEMBER",
        reportedUserId: memberId,
        reason,
        queue: "PLATFORM",
        evidence: { create: { objectS3Key: picture, subjectUserId: memberId } },
        ...data,
      },
    });
    reportIds.push(id);
    return id;
  };
  const hiddenFrom = async (callerId: string) =>
    hiddenAvatarUserIds(
      prisma,
      callerId,
      await prisma.user.findMany({ where: { id: { in: [viewerId, memberId] } }, include: userWithDetailsInclude }),
    );
  const statusOf = async (id: string) => (await prisma.report.findUniqueOrThrow({ where: { id } })).status;

  beforeEach(async () => {
    eventId = await createEvent(prisma);
    eventIds.push(eventId);
    viewerId = await createUser(prisma, SUB_PREFIX);
    memberId = await createUser(prisma, SUB_PREFIX);
    await addMember(prisma, eventId, viewerId, AccessLevel.ORGANIZER);
    await addMember(prisma, eventId, memberId, AccessLevel.PARTICIPANT);
    for (const userId of [viewerId, memberId]) {
      await prisma.userDetails.update({ where: { userId }, data: { avatarS3Key: pictureOf(userId) } });
    }
  });

  afterEach(async () => {
    // A report whose event is gone isn't found by the event.
    await prisma.report.deleteMany({ where: { id: { in: reportIds.splice(0) } } });
    await cleanUp(prisma, eventIds.splice(0), SUB_PREFIX);
  });
  afterAll(() => prisma.$disconnect());

  describe("the picture is hidden from everyone but its owner", () => {
    it.each(["CHILD_SAFETY", "NON_CONSENSUAL_INTIMATE_IMAGE"] as const)(
      "while a %s report that keeps it is open",
      async (reason) => {
        const id = await report(reason);

        expect(await hiddenFrom(viewerId)).toEqual(new Set([memberId]));
        expect(await hiddenFrom(memberId)).toEqual(new Set());

        await prisma.report.update({ where: { id }, data: { status: ReportStatus.DISMISSED, resolvedAt: new Date() } });
        expect(await hiddenFrom(viewerId)).toEqual(new Set());
      },
    );

    it("while the person is suspended", async () => {
      await prisma.user.update({ where: { id: memberId }, data: { suspendedAt: new Date() } });

      expect(await hiddenFrom(viewerId)).toEqual(new Set([memberId]));
    });
  });

  it.each<[string, () => Promise<unknown>]>([
    ["for another reason", () => report("NUDITY_OR_SEXUAL")],
    ["filed when they had no picture", () => report("CHILD_SAFETY", { picture: null })],
    ["about a photo they took", () => report("CHILD_SAFETY", { targetType: "PHOTO" })],
  ])("isn't hidden by a report %s", async (_, file) => {
    await file();

    expect(await hiddenFrom(viewerId)).toEqual(new Set());
  });

  describe("an intimate-image report about a person waits for its own verdict", () => {
    let moderatorId: string;
    let intimate: string;
    let ordinary: string;

    beforeEach(async () => {
      moderatorId = await createUser(prisma, SUB_PREFIX);
      await prisma.user.update({ where: { id: moderatorId }, data: { platformRole: PlatformRole.MODERATOR } });
      intimate = await report("NON_CONSENSUAL_INTIMATE_IMAGE");
      ordinary = await report("HARASSMENT");
    });

    it.each<[string, () => Promise<unknown>]>([
      ["their account is suspended", () => enforcement.suspendUser(memberId, moderatorId)],
      ["the event is deleted", () => enforcement.deleteEvent(eventId, moderatorId)],
    ])("when %s", async (_, decide) => {
      await decide();

      expect(await statusOf(ordinary)).toBe("ACTIONED");
      expect(await statusOf(intimate)).toBe("OPEN");
    });
  });
});
