/**
 * The profile picture on an account's page against a real Postgres
 * (docs/moderation.md §8): who may remove it, what stays of it for an open
 * report, and what an old page or a second request does.
 * Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db account-picture
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own users and events and deletes them afterwards. S3 is an
 * in-memory stand-in and the logger a stub; the evidence service is real.
 */
import { randomUUID } from "node:crypto";
import { PlatformRole, Prisma, ReportReason } from "generated/prisma/client";
import { ChangedSinceShownException } from "src/common/errors/changed-since-shown.exception";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { AccountPictureService } from "src/moderation/platform/account-picture.service";
import { pictureVersionOf } from "src/moderation/platform/profile-pictures";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { cleanUp, createEvent, createUser, describeDbSuite, newClient, outcomeOf, quietLogger } from "./helpers";

const SUB_PREFIX = "dbtest|account-picture|";

describeDbSuite("account picture")("a profile picture on its account's page, against Postgres", () => {
  const prisma = newClient();
  const logger = quietLogger();
  const objects = new Set<string>();
  const s3 = {
    copyObject: (_from: string, to: string) => Promise.resolve((objects.add(to), { sha256: "a".repeat(64) })),
    headObject: (key: string) => Promise.resolve({ exists: objects.has(key), contentType: "image/jpeg", sizeBytes: 1 }),
    deleteObjects: (keys: string[]) => {
      keys.forEach((key) => objects.delete(key));
      return Promise.resolve({ deleted: keys, failed: [] });
    },
  };
  const evidence = new EvidenceService(
    prisma as never,
    s3 as never,
    { getOrThrow: () => 365 } as never,
    logger as never,
    { removeCopies: () => Promise.resolve([]), findReportsWithCopiesLeft: () => Promise.resolve([]) } as never,
  );
  const pictures = new AccountPictureService(
    prisma as never,
    s3 as never,
    new PhotoPurgeService(s3 as never, evidence, logger as never),
    logger as never,
  );

  let eventId: string;
  let moderatorId: string;
  let personId: string;
  let picture: string;
  let version: string;

  const newModerator = async () => {
    const id = await createUser(prisma, SUB_PREFIX);
    await prisma.user.update({ where: { id }, data: { platformRole: PlatformRole.MODERATOR } });
    return id;
  };
  const setPicture = async (userId = personId) => {
    const key = `avatars/${userId}/${randomUUID()}`;
    objects.add(key);
    await prisma.userDetails.update({ where: { userId }, data: { avatarS3Key: key, avatarSha256: "b".repeat(64) } });
    return key;
  };
  const report = (data: Partial<Prisma.ReportUncheckedCreateInput> = {}) =>
    prisma.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        targetType: "MEMBER",
        reportedUserId: personId,
        reason: ReportReason.NUDITY_OR_SEXUAL,
        evidence: { create: { objectS3Key: picture, subjectUserId: personId } },
        ...data,
      },
    });
  const detailsOf = (userId = personId) => prisma.userDetails.findUniqueOrThrow({ where: { userId } });
  const entries = () => prisma.adminAuditEntry.findMany({ where: { targetUserId: personId } });
  const remove = (callerId = moderatorId, shown = version) => pictures.remove(personId, callerId, shown);
  const answerTo = (request: Promise<unknown>): Promise<unknown> =>
    request.then(
      () => "done",
      (error: unknown) => {
        if (error instanceof ChangedSinceShownException) return error.lastChange;
        throw error;
      },
    );

  beforeEach(async () => {
    objects.clear();
    moderatorId = await newModerator();
    personId = await createUser(prisma, SUB_PREFIX);
    picture = await setPicture();
    version = pictureVersionOf(picture)!;
    eventId = await createEvent(prisma);
  });

  afterEach(async () => {
    await prisma.report.deleteMany({ where: { eventId } });
    await cleanUp(prisma, [eventId], SUB_PREFIX);
  });

  afterAll(() => prisma.$disconnect());

  it("goes with its file, and the account stays as it is", async () => {
    await remove();

    expect(await detailsOf()).toMatchObject({ avatarS3Key: null, avatarSha256: null });
    expect(objects).toEqual(new Set());
    expect(await prisma.user.findUniqueOrThrow({ where: { id: personId } })).toMatchObject({ suspendedAt: null });
    expect(await entries()).toMatchObject([
      { action: "ACCOUNT_PICTURE_REMOVED", actorId: moderatorId, details: { pictureVersion: version } },
    ]);
  });

  it("leaves a copy for an open report, which still waits for its verdict", async () => {
    const { id } = await report();

    await remove();

    const kept = await prisma.report.findUniqueOrThrow({ where: { id }, include: { evidence: true } });
    expect(kept.status).toBe("OPEN");
    expect(objects).toEqual(new Set([kept.evidence!.evidenceS3Key]));
  });

  it("can be another moderator's", async () => {
    await prisma.user.update({ where: { id: personId }, data: { platformRole: PlatformRole.MODERATOR } });

    expect(await outcomeOf(remove())).toBe("succeeded");
  });

  describe("a moderator who is part of it", () => {
    it.each([
      ["their own account", "CANNOT_DECIDE_OWN_CASE", () => Promise.resolve((personId = moderatorId))],
      [
        "an account they have an open report about",
        "CANNOT_DECIDE_OWN_CASE",
        () => report({ reporterId: moderatorId }),
      ],
    ])("doesn't decide about %s", async (_what, code, arrange) => {
      await arrange();
      const own = await setPicture();

      expect(await outcomeOf(remove(moderatorId, pictureVersionOf(own)!))).toBe(code);

      expect((await detailsOf()).avatarS3Key).toBe(own);
      expect(objects).toContain(own);
      expect(await entries()).toEqual([]);
    });

    it("gets the same answer for every account while a report about them is open", async () => {
      await report({ reportedUserId: moderatorId, evidence: undefined });

      for (const userId of [personId, moderatorId, await createUser(prisma, SUB_PREFIX), randomUUID()]) {
        expect(await outcomeOf(pictures.remove(userId, moderatorId, version))).toBe("OWN_REPORT_WAITS");
      }
      expect((await detailsOf()).avatarS3Key).toBe(picture);
    });
  });

  describe("from an old page", () => {
    it("keeps a picture that the person set since", async () => {
      const newer = await setPicture();

      expect(await answerTo(remove())).toBeNull();

      expect((await detailsOf()).avatarS3Key).toBe(newer);
      expect(objects).toContain(newer);
      expect(await entries()).toEqual([]);
    });

    it("answers a request that arrives twice as done, and records it once", async () => {
      expect(await Promise.all([1, 2, 3].map(() => answerTo(remove())))).toEqual(["done", "done", "done"]);

      expect(await entries()).toHaveLength(1);
      expect(JSON.stringify(await entries())).not.toContain(picture);
    });

    it("lets one of two moderators do it, and tells the other who", async () => {
      const both = [moderatorId, await newModerator()];

      const answers = await Promise.all(both.map((id) => answerTo(remove(id))));

      const [{ actorId }, ...others] = await entries();
      expect(others).toEqual([]);
      expect(answers[both.indexOf(actorId)]).toBe("done");
      expect(answers.find((answer) => answer !== "done")).toMatchObject({ by: { id: actorId }, byCaller: false });
    });
  });
});
