/**
 * Decisions on a reported profile picture against a real Postgres
 * (docs/moderation.md §3): removing it, dismissing the report, what each
 * settles in the person's other events, and the way there from the app's report.
 * Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db profile-picture-verdicts
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own users and events and deletes them afterwards. S3 is an
 * in-memory stand-in and the logger a stub; the evidence services are real.
 */
import { createHash, randomUUID } from "node:crypto";
import { AccessLevel, PlatformRole, Prisma, ReportReason } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { IdenticalCopiesService } from "src/moderation/evidence/identical-copies.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { PlatformModerationService } from "src/moderation/platform/platform-moderation.service";
import { ReportsService } from "src/moderation/reports.service";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { hiddenAvatarUserIds } from "src/moderation/avatar-visibility";
import { isNobodyFree } from "src/moderation/own-case";
import { ImageUploadService } from "src/images/image-upload.service";
import { UserAvatarService } from "src/users/user-avatar.service";
import { UsersService } from "src/users/users.service";
import { userWithDetailsInclude } from "src/users/users.types";
import {
  addMember,
  changedAfter,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  newClient,
  outcomeOf,
  quietLogger,
  untilOneWaits,
} from "./helpers";

const SUB_PREFIX = "dbtest|picture-verdicts|";
const { NON_CONSENSUAL_INTIMATE_IMAGE: INTIMATE, NUDITY_OR_SEXUAL: NUDITY, CHILD_SAFETY, HARASSMENT } = ReportReason;

const hashOf = (bytes: string) => createHash("sha256").update(bytes).digest("hex");

const fakeS3 = () => {
  const objects = new Map<string, string>();
  const read = (key: string) => {
    const bytes = objects.get(key);
    if (bytes === undefined) throw new Error(`No object ${key}`);
    return bytes;
  };
  return {
    objects,
    copyObject: async (from: string, to: string) => {
      await Promise.resolve();
      objects.set(to, read(from));
      return { sha256: hashOf(read(from)) };
    },
    headObject: (key: string) =>
      Promise.resolve({
        exists: objects.has(key),
        contentType: "image/jpeg",
        sizeBytes: 1024,
        lastModified: new Date(),
      }),
    sha256OfObject: async (key: string) => Promise.resolve(hashOf(read(key))),
    deleteObject: (key: string) => Promise.resolve(void objects.delete(key)),
    deleteObjects: (keys: string[]) => {
      keys.forEach((key) => objects.delete(key));
      return Promise.resolve({ deleted: keys, failed: [] });
    },
  };
};

describeDbSuite("profile picture verdicts")("decisions on a reported profile picture against Postgres", () => {
  const prisma = newClient();
  const logger = quietLogger();
  const config = { getOrThrow: () => 365 };
  const notifications = {
    notify: jest.fn().mockResolvedValue(1),
    notifyPhotoRemoved: jest.fn().mockResolvedValue(1),
    notifyReportToCheck: jest.fn(),
    kick: jest.fn(),
  };
  const eventIds: string[] = [];
  const reportIds: string[] = [];
  let s3: ReturnType<typeof fakeS3>;
  let evidence: EvidenceService;
  let reports: ReportsService;
  let reportsOn: (client: unknown) => ReportsService;
  let moderation: PlatformModerationService;
  let enforcement: PlatformEnforcementService;
  let avatars: UserAvatarService;
  let eventId: string;
  let otherEventId: string;
  let moderatorId: string;
  let memberId: string;
  let picture: string;
  let bytes: string;

  const setPicture = async (userId: string, content: string) => {
    const key = `avatars/${userId}/${randomUUID()}`;
    s3.objects.set(key, content);
    await prisma.userDetails.update({ where: { userId }, data: { avatarS3Key: key, avatarSha256: hashOf(content) } });
    return key;
  };
  const pictureOf = async (userId: string) =>
    (await prisma.userDetails.findUnique({ where: { userId } }))?.avatarS3Key ?? null;
  const newEvent = async () => {
    const id = await createEvent(prisma);
    eventIds.push(id);
    await addMember(prisma, id, await createUser(prisma, SUB_PREFIX), AccessLevel.ORGANIZER);
    await addMember(prisma, id, memberId, AccessLevel.PARTICIPANT);
    return id;
  };
  const report = async (
    reason: ReportReason,
    { keeps = picture, ...data }: Partial<Prisma.ReportUncheckedCreateInput> & { keeps?: string | null } = {},
  ) => {
    const { id } = await prisma.report.create({
      data: {
        eventId,
        eventTitle: "Db test",
        targetType: "MEMBER",
        reportedUserId: memberId,
        reason,
        queue: "PLATFORM",
        evidence: { create: { objectS3Key: keeps, subjectUserId: memberId } },
        ...data,
      },
    });
    reportIds.push(id);
    return id;
  };
  const decide = (id: string, action: "REMOVE_PHOTO" | "REMOVE_MEMBER" | "DISMISS") =>
    reports.resolveAsPlatform(id, moderatorId, action);
  const statusOf = async (id: string) => (await prisma.report.findUniqueOrThrow({ where: { id } })).status;
  /** As the app deletes an account: the picture's object through the evidence, then the rows. */
  const deleteAccount = async () => {
    await evidence.preserveBeforeDelete([picture]);
    s3.objects.delete(picture);
    await prisma.user.delete({ where: { id: memberId } });
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    s3 = fakeS3();
    const args = [prisma as never, s3 as never, config as never] as const;
    const copies = new IdenticalCopiesService(...args, undefined as never, logger as never);
    evidence = new EvidenceService(...args, logger as never, copies);
    Object.assign(copies, { evidenceService: evidence });
    const purge = new PhotoPurgeService(s3 as never, evidence, logger as never);
    reportsOn = (client) =>
      new ReportsService(
        client as never,
        new AbilityFactory(prisma as never),
        new PhotoVisibilityService(prisma as never),
        s3 as never,
        purge,
        evidence,
        notifications as never,
        config as never,
        logger as never,
      );
    reports = reportsOn(prisma);
    moderation = new PlatformModerationService(prisma as never, s3 as never, evidence, logger as never);
    enforcement = new PlatformEnforcementService(prisma as never, s3 as never, evidence, purge, logger as never);
    avatars = new UserAvatarService(
      prisma as never,
      new UsersService(prisma as never, ...(Array(5) as [never, never, never, never, never]), logger as never),
      new ImageUploadService(s3 as never, evidence, copies, purge, logger as never),
      logger as never,
    );

    moderatorId = await createUser(prisma, SUB_PREFIX);
    await prisma.user.update({ where: { id: moderatorId }, data: { platformRole: PlatformRole.MODERATOR } });
    memberId = await createUser(prisma, SUB_PREFIX);
    bytes = `picture ${randomUUID()}`;
    picture = await setPicture(memberId, bytes);
    eventId = await newEvent();
    otherEventId = await newEvent();
  });

  afterEach(async () => {
    await prisma.report.deleteMany({
      where: { OR: [{ id: { in: reportIds.splice(0) } }, { resolvedById: moderatorId }] },
    });
    await cleanUp(prisma, eventIds.splice(0), SUB_PREFIX);
  });
  afterAll(() => prisma.$disconnect());

  describe("REMOVE_PHOTO", () => {
    it("removes the picture from the profile and from storage, and tells nobody", async () => {
      const id = await report(INTIMATE);

      await decide(id, "REMOVE_PHOTO");

      expect(await prisma.report.findUniqueOrThrow({ where: { id }, include: { evidence: true } })).toMatchObject({
        status: "ACTIONED",
        closedReason: "PHOTO_REMOVED",
        closedByRole: "PLATFORM",
        // An intimate image leaves only its hash behind.
        evidence: { objectS3Key: null, evidenceS3Key: null, sha256: hashOf(bytes) },
      });
      expect(await prisma.userDetails.findUniqueOrThrow({ where: { userId: memberId } })).toMatchObject({
        avatarS3Key: null,
        avatarSha256: null,
      });
      expect([...s3.objects.keys()]).toEqual([]);
      expect(await prisma.eventAccess.count({ where: { userId: memberId } })).toBe(2);
      expect(notifications.notify).not.toHaveBeenCalled();
      expect(await prisma.adminAuditEntry.findFirstOrThrow({ where: { reportId: id } })).toMatchObject({
        action: "REPORT_PHOTO_REMOVED",
        actorId: moderatorId,
      });
    });

    it("on a child-safety report keeps the evidence, and an identical picture goes", async () => {
      const copyOwnerId = await createUser(prisma, SUB_PREFIX);
      await setPicture(copyOwnerId, bytes);
      const id = await report(CHILD_SAFETY);

      await decide(id, "REMOVE_PHOTO");

      expect(await pictureOf(memberId)).toBeNull();
      expect(await pictureOf(copyOwnerId)).toBeNull();
      const { evidenceS3Key } = await prisma.reportEvidence.findUniqueOrThrow({ where: { reportId: id } });
      expect(s3.objects.get(evidenceS3Key!)).toBe(bytes);
    });

    it.each<[string, () => Promise<unknown>]>([
      ["the event is deleted", () => enforcement.deleteEvent(eventId, moderatorId)],
      ["the account is suspended", () => enforcement.suspendUser(memberId, moderatorId)],
      ["the account is deleted", deleteAccount],
      [
        "the event and the account are deleted",
        async () => {
          await enforcement.deleteEvent(eventId, moderatorId);
          await deleteAccount();
        },
      ],
    ])("upholds an intimate-image report also once %s, and an identical picture goes", async (_, happen) => {
      const copyOwnerId = await createUser(prisma, SUB_PREFIX);
      await setPicture(copyOwnerId, bytes);
      const id = await report(INTIMATE);
      await happen();
      expect(await statusOf(id)).toBe("OPEN");

      await decide(id, "REMOVE_PHOTO");

      expect(await prisma.report.findUniqueOrThrow({ where: { id } })).toMatchObject({
        status: "ACTIONED",
        closedReason: "PHOTO_REMOVED",
      });
      expect(await pictureOf(memberId)).toBeNull();
      expect(await pictureOf(copyOwnerId)).toBeNull();
    });

    it("leaves a picture the person has set since, and says that there is one", async () => {
      const id = await report(INTIMATE);
      const another = async () => moderation.memberHasAnotherPicture(await moderation.getReport(id), moderatorId);
      expect(await another()).toBe(false);
      await evidence.preserveBeforeDelete([picture]);
      const newer = await setPicture(memberId, "a new picture");
      expect(await another()).toBe(true);

      await decide(id, "REMOVE_PHOTO");

      expect(await statusOf(id)).toBe("ACTIONED");
      expect(await pictureOf(memberId)).toBe(newer);
      expect(s3.objects.has(newer)).toBe(true);
      expect(await another()).toBe(true);
    });

    it("settles the reports on that picture in every event, and no others", async () => {
      const id = await report(INTIMATE);
      const settled = [
        await report(INTIMATE),
        await report(NUDITY),
        await report(INTIMATE, { eventId: otherEventId }),
        await report(NUDITY, { eventId: otherEventId }),
      ];
      const open = [
        await report(INTIMATE, { keeps: `avatars/${memberId}/newer`, eventId: otherEventId }),
        await report(HARASSMENT),
        await report(CHILD_SAFETY),
        await report(CHILD_SAFETY, { eventId: otherEventId }),
      ];

      await decide(id, "REMOVE_PHOTO");

      expect(await Promise.all(settled.map(statusOf))).toEqual(settled.map(() => "ACTIONED"));
      expect(await Promise.all(open.map(statusOf))).toEqual(open.map(() => "OPEN"));
    });

    it.each([NUDITY, CHILD_SAFETY, HARASSMENT])(
      "on a %s report leaves an intimate-image one for its own verdict, which still works",
      async (reason) => {
        const id = await report(reason);
        const intimate = await report(INTIMATE, { eventId: otherEventId });

        await decide(id, "REMOVE_PHOTO");
        expect(await statusOf(id)).toBe("ACTIONED");
        expect(await pictureOf(memberId)).toBeNull();
        expect(await statusOf(intimate)).toBe("OPEN");

        await decide(intimate, "REMOVE_PHOTO");
        expect(await statusOf(intimate)).toBe("ACTIONED");
      },
    );

    it("needs a picture, except on an intimate-image report, which had one", async () => {
      expect(await outcomeOf(decide(await report(HARASSMENT, { keeps: null }), "REMOVE_PHOTO"))).toBe(
        "REPORTED_PHOTO_GONE",
      );
      expect(await outcomeOf(decide(await report(INTIMATE, { keeps: null }), "REMOVE_PHOTO"))).toBe("succeeded");
      expect(await pictureOf(memberId)).toBe(picture);
    });
  });

  describe("DISMISS", () => {
    it.each([INTIMATE, NUDITY])("of a %s report counts for the same picture in every event", async (reason) => {
      const id = await report(reason);
      const same = await report(reason, { eventId: otherEventId });
      const open = [
        await report(reason, { keeps: `avatars/${memberId}/newer`, eventId: otherEventId }),
        await report(reason === NUDITY ? INTIMATE : NUDITY, { eventId: otherEventId }),
        await report(HARASSMENT, { eventId: otherEventId }),
        await report(CHILD_SAFETY, { eventId: otherEventId }),
      ];

      await decide(id, "DISMISS");

      expect(await statusOf(same)).toBe("DISMISSED");
      expect(await Promise.all(open.map(statusOf))).toEqual(open.map(() => "OPEN"));
      expect(await pictureOf(memberId)).toBe(picture);
    });

    it("counts for the same picture once the account is deleted", async () => {
      const id = await report(INTIMATE);
      const same = await report(INTIMATE, { eventId: otherEventId });
      await deleteAccount();

      await decide(id, "DISMISS");

      expect(await statusOf(same)).toBe("DISMISSED");
    });

    it("of a child-safety report leaves one in another event open", async () => {
      const id = await report(CHILD_SAFETY);
      const other = await report(CHILD_SAFETY, { eventId: otherEventId });

      await decide(id, "DISMISS");

      expect(await statusOf(other)).toBe("OPEN");
    });

    it("is refused when the same picture was reported in another event since the page was opened", async () => {
      const id = await report(INTIMATE);
      const shown = {
        loss: { photos: 0, event: false },
        newestTargetReportAt: await reports.newestTargetReportAt(await moderation.getReport(id), moderatorId),
      };
      const later = await report(INTIMATE, { eventId: otherEventId });

      expect(await outcomeOf(reports.resolveAsPlatform(id, moderatorId, "DISMISS", undefined, shown))).toBe(
        "CHANGED_SINCE_SHOWN",
      );
      expect(await statusOf(later)).toBe("OPEN");
    });

    it("warns of what it would delete in the other event", async () => {
      await createPhoto(prisma, otherEventId, memberId);
      await prisma.eventAccess.deleteMany({ where: { eventId: otherEventId } });
      const id = await report(INTIMATE);
      const loss = async () => reports.lossIfDismissed(await moderation.getReport(id), moderatorId);
      expect(await loss()).toEqual({ photos: 0, event: false });

      await report(INTIMATE, { eventId: otherEventId });

      expect(await loss()).toEqual({ photos: 1, event: true });
    });
  });

  describe("REMOVE_MEMBER", () => {
    it("removes them from its event only, and leaves the reports in the other one open", async () => {
      const id = await report(HARASSMENT);
      const others = [
        await report(INTIMATE, { eventId: otherEventId }),
        await report(NUDITY, { eventId: otherEventId }),
        await report(HARASSMENT, { eventId: otherEventId }),
      ];

      await decide(id, "REMOVE_MEMBER");

      expect(await Promise.all(others.map(statusOf))).toEqual(others.map(() => "OPEN"));
      expect(await pictureOf(memberId)).toBe(picture);
      expect(await prisma.eventAccess.findMany({ where: { userId: memberId } })).toMatchObject([
        { eventId: otherEventId },
      ]);
    });

    it("on an intimate-image report makes the picture a removed one, which settles it in the other event", async () => {
      const id = await report(INTIMATE);
      const [intimate, harassment] = [
        await report(INTIMATE, { eventId: otherEventId }),
        await report(HARASSMENT, { eventId: otherEventId }),
      ];

      await decide(id, "REMOVE_MEMBER");

      expect(await pictureOf(memberId)).toBeNull();
      expect(await prisma.report.findUniqueOrThrow({ where: { id: intimate } })).toMatchObject({
        status: "ACTIONED",
        closedReason: "PHOTO_REMOVED",
      });
      expect(await statusOf(harassment)).toBe("OPEN");
      expect(await prisma.eventAccess.count({ where: { userId: memberId, eventId: otherEventId } })).toBe(1);
    });
  });

  it.each(["REMOVE_PHOTO", "DISMISS"] as const)(
    "%s is refused to a moderator who reported the same picture in another event",
    async (action) => {
      const id = await report(INTIMATE);
      await report(INTIMATE, { eventId: otherEventId, reporterId: moderatorId });

      expect(await outcomeOf(decide(id, action))).toBe("CANNOT_RESOLVE_OWN_REPORT");
      expect(await statusOf(id)).toBe("OPEN");
    },
  );

  describe("when nobody else can decide", () => {
    it.each<[string, boolean, () => Promise<unknown>]>([
      [
        "is the only moderator's own case with one they filed on it",
        true,
        () => report(INTIMATE, { eventId: null, reporterId: moderatorId }),
      ],
      [
        "isn't with a report on another picture",
        false,
        () => report(INTIMATE, { keeps: `avatars/${memberId}/newer`, reporterId: moderatorId }),
      ],
      [
        "isn't with one for another reason",
        false,
        () => report(HARASSMENT, { eventId: otherEventId, reporterId: moderatorId }),
      ],
    ])("a report on a picture %s, wherever it was filed", async (_, isOwn, file) => {
      await file();
      for (const from of [eventId, null]) {
        const id = await report(INTIMATE, { eventId: from });
        expect(await isNobodyFree(prisma, id)).toBe(isOwn);
        expect(await outcomeOf(decide(id, "DISMISS"))).toBe(isOwn ? "CANNOT_RESOLVE_OWN_REPORT" : "succeeded");
      }
    });

    it.each([
      ["an intimate-image report", INTIMATE, false],
      ["an intimate-image report whose event is gone", INTIMATE, true],
      ["a child-safety report", CHILD_SAFETY, false],
      ["a child-safety report whose event is gone", CHILD_SAFETY, true],
    ] as const)("%s waits when the only moderator can't give both answers", async (_, reason, isGone) => {
      await report(NUDITY, { eventId: otherEventId, reporterId: moderatorId });
      const id = await report(reason, isGone ? { eventId: null } : {});

      expect(await isNobodyFree(prisma, id)).toBe(true);
      expect(await outcomeOf(decide(id, "REMOVE_PHOTO"))).toBe("CANNOT_RESOLVE_OWN_REPORT");
      expect(await outcomeOf(decide(id, "DISMISS"))).toBe("succeeded");
    });

    it("waits when neither of two moderators can give both answers, until someone can", async () => {
      const newModerator = async () => {
        const id = await createUser(prisma, SUB_PREFIX);
        await prisma.user.update({ where: { id }, data: { platformRole: PlatformRole.MODERATOR } });
        return id;
      };
      const removerId = await newModerator();
      // The removal closes this one, and the dismissal the next.
      await report(NUDITY, { eventId: otherEventId, reporterId: moderatorId });
      await report(HARASSMENT, { reporterId: removerId });
      const id = await report(INTIMATE);
      expect(await outcomeOf(decide(id, "REMOVE_PHOTO"))).toBe("CANNOT_RESOLVE_OWN_REPORT");
      expect(await outcomeOf(reports.resolveAsPlatform(id, removerId, "DISMISS"))).toBe("CANNOT_RESOLVE_OWN_REPORT");
      expect(await isNobodyFree(prisma, id)).toBe(true);

      await newModerator();
      expect(await isNobodyFree(prisma, id)).toBe(false);
    });

    it("asks for both answers only for the reasons that are the platform's alone", async () => {
      await report(NUDITY, { eventId: otherEventId, reporterId: moderatorId });
      expect(await isNobodyFree(prisma, await report(HARASSMENT))).toBe(false);
    });

    it("doesn't take reports from two deleted events for one case", async () => {
      await report(HARASSMENT, { eventId: null, reporterId: moderatorId });
      expect(await isNobodyFree(prisma, await report(HARASSMENT, { eventId: null }))).toBe(false);
    });

    it("doesn't take reports about two deleted accounts for one case", async () => {
      await report(HARASSMENT, { reportedUserId: null, keeps: null, reporterId: moderatorId });
      expect(await isNobodyFree(prisma, await report(HARASSMENT, { reportedUserId: null, keeps: null }))).toBe(false);
    });
  });

  describe("at the same moment", () => {
    /** A verdict that lets `meanwhile` start once its first report is closed, and goes on when that waits for it. */
    const reportsWith = (meanwhile: () => Promise<unknown>) => {
      const started: Promise<unknown>[] = [];
      const client = changedAfter(prisma, "Report", "updateManyAndReturn", async () => {
        started.push(outcomeOf(meanwhile()));
        await untilOneWaits(prisma);
      });
      return { held: reportsOn(client), other: () => started[0] };
    };

    it("a report filed in another event waits for the dismissal, so it isn't closed unread", async () => {
      const id = await report(NUDITY);
      await report(NUDITY, { eventId: otherEventId });
      const filerId = await createUser(prisma, SUB_PREFIX);
      await addMember(prisma, otherEventId, filerId, AccessLevel.PARTICIPANT);
      const shown = {
        loss: { photos: 0, event: false },
        newestTargetReportAt: await reports.newestTargetReportAt(await moderation.getReport(id), moderatorId),
      };
      const { held, other } = reportsWith(() =>
        reports.reportMember(otherEventId, memberId, filerId, { reason: NUDITY } as never),
      );

      expect(await outcomeOf(held.resolveAsPlatform(id, moderatorId, "DISMISS", undefined, shown))).toBe("succeeded");

      expect(await other()).toBe("succeeded");
      expect(await prisma.report.findFirstOrThrow({ where: { reporterId: filerId } })).toMatchObject({
        status: "OPEN",
      });
    });

    it.each(["REMOVE_PHOTO", "DISMISS"] as const)(
      "two verdicts on the same picture in two events take turns: %s",
      async (action) => {
        const id = await report(INTIMATE);
        const otherId = await report(INTIMATE, { eventId: otherEventId });
        const { held, other } = reportsWith(() => decide(otherId, action));

        expect(await outcomeOf(held.resolveAsPlatform(id, moderatorId, action))).toBe("succeeded");

        expect(await other()).toBe("REPORT_ALREADY_RESOLVED");
        expect(await statusOf(otherId)).toBe(action === "DISMISS" ? "DISMISSED" : "ACTIONED");
      },
    );
  });

  describe("from the report in the app to the verdict", () => {
    /** Someone else in the event reports the person, as the app does. */
    const file = async (reason: ReportReason, inEvent = eventId) => {
      const filerId = await createUser(prisma, SUB_PREFIX);
      await addMember(prisma, inEvent, filerId, AccessLevel.PARTICIPANT);
      const { id } = await reports.reportMember(inEvent, memberId, filerId, { reason } as never);
      reportIds.push(id);
      return id;
    };
    const evidenceOf = (reportId: string) => prisma.reportEvidence.findUniqueOrThrow({ where: { reportId } });
    const isHidden = async () => {
      const viewerId = await createUser(prisma, SUB_PREFIX);
      const member = await prisma.user.findUniqueOrThrow({ where: { id: memberId }, include: userWithDetailsInclude });
      return (await hiddenAvatarUserIds(prisma, viewerId, [member])).has(memberId);
    };
    /** The person sets another picture in the app. */
    const changePicture = async () => {
      const uploadId = randomUUID();
      const key = `avatars/${memberId}/${uploadId}`;
      s3.objects.set(key, `another ${uploadId}`);
      await avatars.confirmUpload(memberId, uploadId);
      return key;
    };

    it("an intimate image is hidden at once, due in 48 hours, and removed", async () => {
      const id = await file(INTIMATE);

      const { queue, removalDueAt, createdAt } = await prisma.report.findUniqueOrThrow({ where: { id } });
      expect(queue).toBe("PLATFORM");
      expect(removalDueAt!.getTime() - createdAt.getTime()).toBeGreaterThan(47.9 * 60 * 60 * 1000);
      expect(await isHidden()).toBe(true);

      await decide(id, "REMOVE_PHOTO");

      expect(await pictureOf(memberId)).toBeNull();
      expect([...s3.objects.keys()]).toEqual([]);
      await expect(file(INTIMATE, otherEventId)).rejects.toThrow("only when they have a profile picture");
    });

    it("a dismissal shows the picture again, and closes the report of it in another event", async () => {
      const id = await file(INTIMATE);
      const other = await file(INTIMATE, otherEventId);

      await decide(id, "DISMISS");

      expect(await statusOf(other)).toBe("DISMISSED");
      expect(await isHidden()).toBe(false);
      expect(await pictureOf(memberId)).toBe(picture);
    });

    it("nudity goes to the platform and hides nothing", async () => {
      const id = await file(NUDITY);

      expect(await prisma.report.findUniqueOrThrow({ where: { id } })).toMatchObject({ queue: "PLATFORM" });
      expect(await isHidden()).toBe(false);
    });

    it.each<[string, () => Promise<string | null>]>([
      ["changes", changePicture],
      ["removes", () => avatars.remove(memberId).then(() => null)],
    ])(
      "the moderator still has the picture when the person %s it, and removing it leaves the new one",
      async (_, act) => {
        const id = await file(NUDITY);
        const now = await act();
        expect(s3.objects.has(picture)).toBe(false);
        expect(s3.objects.get((await evidenceOf(id)).evidenceS3Key!)).toBe(bytes);

        await decide(id, "REMOVE_PHOTO");

        expect(await statusOf(id)).toBe("ACTIONED");
        expect(await pictureOf(memberId)).toBe(now);
      },
    );

    it("the evidence outlives the account, and the evidence job leaves it", async () => {
      const id = await file(CHILD_SAFETY);
      await deleteAccount();

      await evidence.runEvidenceJob();

      expect(s3.objects.get((await evidenceOf(id)).evidenceS3Key!)).toBe(bytes);
      expect(await statusOf(id)).toBe("OPEN");
    });

    it.each([NUDITY, CHILD_SAFETY, HARASSMENT])(
      "dismissing a %s report leaves the ones on a newer picture open, and closes those with the same or none",
      async (reason) => {
        const none = await report(reason, { keeps: null });
        const same = await file(reason);
        const id = await file(reason);
        await changePicture();
        const newer = await file(reason);

        await decide(id, "DISMISS");

        expect(await Promise.all([none, same, newer].map(statusOf))).toEqual(["DISMISSED", "DISMISSED", "OPEN"]);
      },
    );

    it("dismissing a report without a picture closes none that keeps one", async () => {
      const id = await report(HARASSMENT, { keeps: null });
      const none = await report(NUDITY, { keeps: null });
      const nudity = await file(NUDITY);

      await decide(id, "DISMISS");

      expect(await Promise.all([none, nudity].map(statusOf))).toEqual(["DISMISSED", "OPEN"]);
    });

    it("says that a moderator is free whose own report is on a newer picture", async () => {
      const id = await file(NUDITY);
      await changePicture();
      await report(NUDITY, { keeps: await pictureOf(memberId), reporterId: moderatorId });

      expect(await isNobodyFree(prisma, id)).toBe(false);
      expect(await outcomeOf(decide(id, "DISMISS"))).toBe("succeeded");
    });
  });

  it("removing an identical picture settles the intimate-image reports on it in every event", async () => {
    const copyOwnerId = await createUser(prisma, SUB_PREFIX);
    const copy = await setPicture(copyOwnerId, bytes);
    const onCopy = { reportedUserId: copyOwnerId, keeps: copy };
    const settled = [await report(INTIMATE, onCopy), await report(INTIMATE, { ...onCopy, eventId: otherEventId })];
    const harassment = await report(HARASSMENT, onCopy);

    await decide(await report(INTIMATE), "REMOVE_PHOTO");

    expect(await pictureOf(copyOwnerId)).toBeNull();
    expect(await Promise.all(settled.map(statusOf))).toEqual(["ACTIONED", "ACTIONED"]);
    expect(await statusOf(harassment)).toBe("OPEN");
  });
});
