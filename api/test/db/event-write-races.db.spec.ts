/**
 * Event writes that lose a race, against a real Postgres: the unique index,
 * the missing row and the row lock every other suite mocks. Each test runs the
 * competing change right after the first read of the request under test, so the
 * request always acts on what it read before. Opt-in, and not in CI:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own users and events and deletes them afterwards.
 */
import { NotFoundException } from "@nestjs/common";
import {
  AccessLevel,
  PhotoStatus,
  Prisma,
  PrismaClient,
  ReportReason,
  ReportTargetType,
} from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { ApiException } from "src/common/errors/api.exception";
import { removeMemberInTransaction } from "src/events/event-membership";
import { EventsService } from "src/events/events.service";
import { EventPlanService } from "src/plans/event-plan.service";
import { galleryStateOf } from "src/plans/plans.constants";
import { isForeignKeyViolation } from "src/prisma/prisma.errors";
import {
  addMember,
  changedAfter,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  newClient,
  quietLogger,
  untilOneWaits,
} from "./helpers";

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|eventraces|";
const HOUR_MS = 60 * 60 * 1000;

/** The client with `change` run once, after the first findUnique on `model` has returned. */
const changedAfterRead = (
  client: PrismaClient,
  readModel: "Event" | "EventAccess" | "EventBan" | "EventInvite",
  change: () => Promise<unknown>,
): unknown => {
  let changed = false;
  return client.$extends({
    query: {
      $allModels: {
        async findUnique({ model, args, query }) {
          const read = await query(args);
          if (model === readModel && !changed) {
            changed = true;
            await change();
          }
          return read;
        },
      },
    },
  });
};

const serviceOn = (client: PrismaClient, prisma: unknown = client) =>
  new EventsService(
    prisma as never,
    new AbilityFactory(client as never),
    { purgeObjects: jest.fn(() => Promise.resolve()) } as never,
    { getDownloadUrl: jest.fn(() => Promise.resolve(null)) } as never,
    new EventPlanService(client as never),
    { countVisibleByUploader: jest.fn(() => Promise.resolve(new Map())) } as never,
    { kick: jest.fn() } as never,
    { kick: jest.fn() } as never,
    quietLogger() as never,
  );

const failureOf = (request: Promise<unknown>) =>
  request.then(
    () => "succeeded",
    (error: unknown) => (error instanceof ApiException ? (error.getResponse() as { code: string }).code : error),
  );

describeDbSuite("event write races")("event write races against Postgres", () => {
  const a = newClient();
  const b = newClient();
  const eventIds: string[] = [];

  const newUser = async () => {
    const id = await createUser(a, SUB_PREFIX);
    await a.user.update({ where: { id }, data: { termsAcceptedAt: new Date() } });
    return id;
  };

  const newEvent = async (organizerIds: string[], { closed = false, ended = false } = {}) => {
    const id = await createEvent(a, {
      creatorId: organizerIds[0],
      galleryOpensAt: new Date(Date.now() - 2 * HOUR_MS),
      ...(closed && { galleryClosesAt: new Date(Date.now() - HOUR_MS) }),
      ...(ended && { galleryClosesAt: new Date(Date.now() + 24 * HOUR_MS), deactivatedAt: new Date() }),
    });
    eventIds.push(id);
    for (const userId of organizerIds) await addMember(a, id, userId, AccessLevel.ORGANIZER);
    await a.eventInvite.create({ data: { eventId: id, token: `dbtest-${id}`, accessLevel: AccessLevel.PARTICIPANT } });
    return id;
  };

  const reset = async () => cleanUp(a, eventIds.splice(0), SUB_PREFIX);

  beforeAll(async () => {
    await Promise.all([a.$connect(), b.$connect()]);
    await reset();
  });

  afterEach(reset);

  afterAll(async () => {
    await Promise.all([a.$disconnect(), b.$disconnect()]);
  });

  it.each([
    ["with places left", false],
    ["when the first join took the last place", true],
  ])("answers ALREADY_A_MEMBER to the second of two joins by one person %s", async (_, lastPlace) => {
    const [hostId, joinerId] = [await newUser(), await newUser()];
    const eventId = await newEvent([hostId]);
    if (lastPlace) {
      const { memberLimit } = (await a.event.findUniqueOrThrow({ where: { id: eventId }, select: { plan: true } }))
        .plan;
      for (let taken = 1; taken < (memberLimit as number) - 1; taken++) {
        await addMember(a, eventId, await newUser(), AccessLevel.VIEWER);
      }
    }
    const join = (service: EventsService) => service.joinByInvitationUrl(joinerId, `dbtest-${eventId}`);
    const second = serviceOn(
      a,
      changedAfterRead(a, "EventAccess", () => join(serviceOn(b))),
    );

    expect(await failureOf(join(second))).toBe("ALREADY_A_MEMBER");
    expect(await a.eventAccess.count({ where: { eventId, userId: joinerId } })).toBe(1);
  });

  it.each<[string, (service: EventsService, eventId: string, callerId: string) => Promise<unknown>]>([
    ["deletes", (service, eventId, callerId) => service.delete(eventId, callerId)],
    ["edits", (service, eventId, callerId) => service.update(eventId, callerId, { title: "Late" })],
    ["deactivates", (service, eventId, callerId) => service.deactivate(eventId, callerId)],
  ])("answers 404 to an organizer who %s an event another organizer deleted first", async (_, act) => {
    const [first, second] = [await newUser(), await newUser()];
    const eventId = await newEvent([first, second], { closed: true });
    const late = serviceOn(
      a,
      changedAfterRead(a, "Event", () => serviceOn(b).delete(eventId, first)),
    );

    expect(await failureOf(act(late, eventId, second))).toBeInstanceOf(NotFoundException);
  });

  it("keeps an upcoming event closed when it is deactivated while another organizer moves its date", async () => {
    const [first, second] = [await newUser(), await newUser()];
    const eventId = await newEvent([first, second]);
    await a.event.update({ where: { id: eventId }, data: { galleryOpensAt: new Date(Date.now() + 24 * HOUR_MS) } });
    const late = serviceOn(
      a,
      changedAfterRead(a, "Event", () => serviceOn(b).deactivate(eventId, first)),
    );
    const date = new Date(Date.now() + 10 * 24 * HOUR_MS).toISOString().slice(0, 10);

    expect(await failureOf(late.update(eventId, second, { date }))).toBe("EVENT_SCHEDULE_LOCKED");
    const event = await a.event.findUniqueOrThrow({ where: { id: eventId } });
    expect(galleryStateOf(event)).toBe("CLOSED");
  });

  it("answers 404 to a new invite link for an event that was deleted first", async () => {
    const hostId = await newUser();
    const eventId = await newEvent([hostId]);
    const late = serviceOn(
      a,
      changedAfterRead(a, "EventInvite", () => b.event.delete({ where: { id: eventId } })),
    );

    const regenerate = late.regenerateInvite(eventId, hostId, AccessLevel.PARTICIPANT);

    expect(await failureOf(regenerate)).toBeInstanceOf(NotFoundException);
  });

  it("answers 404 to a join whose event was deleted first", async () => {
    const [hostId, joinerId] = [await newUser(), await newUser()];
    const eventId = await newEvent([hostId]);
    const late = serviceOn(
      a,
      changedAfterRead(a, "EventInvite", () => b.event.delete({ where: { id: eventId } })),
    );

    expect(await failureOf(late.joinByInvitationUrl(joinerId, `dbtest-${eventId}`))).toBeInstanceOf(NotFoundException);
  });

  it.each([
    ["suspended", { suspendedAt: new Date() }, "EVENT_SUSPENDED"],
    ["put under review", { underReviewAt: new Date() }, "EVENT_UNDER_REVIEW"],
    ["closed", { galleryClosesAt: new Date(Date.now() - 1000) }, "EVENT_GALLERY_CLOSED"],
    ["ended, with a day left to save its photos", { deactivatedAt: new Date() }, "EVENT_GALLERY_CLOSED"],
  ])("lets nobody into an event that was %s first", async (_, data, code) => {
    const [hostId, joinerId] = [await newUser(), await newUser()];
    const eventId = await newEvent([hostId]);
    const late = serviceOn(
      a,
      changedAfterRead(a, "Event", () => b.event.update({ where: { id: eventId }, data })),
    );

    expect(await failureOf(late.joinByInvitationUrl(joinerId, `dbtest-${eventId}`))).toBe(code);
    expect(await a.eventAccess.count({ where: { eventId, userId: joinerId } })).toBe(0);
  });

  it("lets nobody into an event they were banned from while their join was in flight", async () => {
    const [hostId, joinerId] = [await newUser(), await newUser()];
    const eventId = await newEvent([hostId]);
    const late = serviceOn(
      a,
      changedAfterRead(a, "EventBan", () => b.eventBan.create({ data: { eventId, userId: joinerId } })),
    );

    expect(await failureOf(late.joinByInvitationUrl(joinerId, `dbtest-${eventId}`))).toBe("REMOVED_FROM_EVENT");
    expect(await a.eventAccess.count({ where: { eventId, userId: joinerId } })).toBe(0);
  });

  describe("two organizers changing an upcoming event at once", () => {
    const DAY_MS = 24 * HOUR_MS;
    const dayFromNow = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
    const upcoming = async () => {
      const organizers = [await newUser(), await newUser()];
      const eventId = await newEvent(organizers);
      await a.event.update({
        where: { id: eventId },
        data: {
          date: new Date(`${dayFromNow(10)}T00:00:00.000Z`),
          timezone: "UTC",
          galleryWindowDays: 14,
          galleryOpensAt: new Date(`${dayFromNow(10)}T00:00:00.000Z`),
          galleryClosesAt: new Date(`${dayFromNow(23)}T23:59:59.999Z`),
        },
      });
      return { eventId, organizers };
    };

    it("keeps the new date of one and the new length of the other", async () => {
      const { eventId, organizers } = await upcoming();
      const late = serviceOn(
        a,
        changedAfterRead(a, "Event", () => serviceOn(b).update(eventId, organizers[0], { date: dayFromNow(20) })),
      );

      await late.update(eventId, organizers[1], { galleryWindowDays: 7 });

      const event = await a.event.findUniqueOrThrow({ where: { id: eventId } });
      expect(event).toMatchObject({
        date: new Date(`${dayFromNow(20)}T00:00:00.000Z`),
        galleryWindowDays: 7,
        galleryOpensAt: new Date(`${dayFromNow(20)}T00:00:00.000Z`),
        galleryClosesAt: new Date(`${dayFromNow(26)}T23:59:59.999Z`),
      });
    });

    it("waits for a change that isn't saved yet", async () => {
      const { eventId, organizers } = await upcoming();
      let second: Promise<unknown> = Promise.resolve();
      await b.$transaction(async (tx) => {
        await tx.event.update({ where: { id: eventId }, data: { galleryWindowDays: 7 } });
        second = failureOf(serviceOn(a).update(eventId, organizers[1], { date: dayFromNow(20) }));
        await Promise.race([second, untilOneWaits(a)]);
      });

      expect(await second).toBe("succeeded");
      const event = await a.event.findUniqueOrThrow({ where: { id: eventId } });
      expect(event).toMatchObject({
        galleryWindowDays: 7,
        galleryOpensAt: new Date(`${dayFromNow(20)}T00:00:00.000Z`),
        galleryClosesAt: new Date(`${dayFromNow(26)}T23:59:59.999Z`),
      });
    });

    it("saves a new title without waiting for the schedule, and changes nothing else", async () => {
      const { eventId, organizers } = await upcoming();
      const late = serviceOn(
        a,
        changedAfterRead(a, "Event", () => serviceOn(b).update(eventId, organizers[0], { date: dayFromNow(20) })),
      );

      await late.update(eventId, organizers[1], { title: "Lake weekend" });

      expect(await a.event.findUniqueOrThrow({ where: { id: eventId } })).toMatchObject({
        title: "Lake weekend",
        date: new Date(`${dayFromNow(20)}T00:00:00.000Z`),
      });
    });
  });

  describe("a join and a removal of the same person at once", () => {
    // They left before, so the removal finds no membership to wait for.
    const remove = (tx: Prisma.TransactionClient, eventId: string, userId: string, removedById: string) =>
      removeMemberInTransaction(tx, {
        eventId,
        userId,
        removedBy: { id: removedById, role: "ORGANIZER" },
        photos: "KEEP",
      });
    const membershipAndBan = async (eventId: string, userId: string) => ({
      member: (await a.eventAccess.count({ where: { eventId, userId } })) > 0,
      banned: (await a.eventBan.count({ where: { eventId, userId } })) > 0,
    });

    it("makes the join wait for a ban that isn't saved yet, and refuses it", async () => {
      const [hostId, joinerId] = [await newUser(), await newUser()];
      const eventId = await newEvent([hostId]);
      let joined: Promise<unknown> = Promise.resolve();
      await b.$transaction(async (tx) => {
        await remove(tx, eventId, joinerId, hostId);
        joined = failureOf(serviceOn(a).joinByInvitationUrl(joinerId, `dbtest-${eventId}`));
        await Promise.race([joined, untilOneWaits(a)]);
      });

      expect(await joined).toBe("REMOVED_FROM_EVENT");
      expect(await membershipAndBan(eventId, joinerId)).toEqual({ member: false, banned: true });
    });

    it("makes the removal wait for a join that isn't saved yet, and removes them", async () => {
      const [hostId, joinerId] = [await newUser(), await newUser()];
      const eventId = await newEvent([hostId]);
      let removed: Promise<unknown> = Promise.resolve();
      const joining = changedAfter(a, "EventAccess", "create", async () => {
        removed = b.$transaction((tx) => remove(tx, eventId, joinerId, hostId));
        await Promise.race([removed, untilOneWaits(b)]);
      });

      expect(await failureOf(serviceOn(a, joining).joinByInvitationUrl(joinerId, `dbtest-${eventId}`))).toBe(
        "succeeded",
      );
      await removed;
      expect(await membershipAndBan(eventId, joinerId)).toEqual({ member: false, banned: true });
    });

    it("lets someone else join without waiting for the removal", async () => {
      const [hostId, removedId, joinerId] = [await newUser(), await newUser(), await newUser()];
      const eventId = await newEvent([hostId]);
      await b.$transaction(async (tx) => {
        await remove(tx, eventId, removedId, hostId);
        const joined = failureOf(serviceOn(a).joinByInvitationUrl(joinerId, `dbtest-${eventId}`));
        expect(await Promise.race([joined, untilOneWaits(a)])).toBe("succeeded");
      });
    });
  });

  it.each(["demote", "remove"] as const)(
    "refuses to %s a member who became the last organizer while the request was in flight",
    async (action) => {
      const [hostId, targetId] = [await newUser(), await newUser()];
      const eventId = await newEvent([hostId]);
      await addMember(a, eventId, targetId, AccessLevel.PARTICIPANT);
      const late = serviceOn(
        a,
        changedAfterRead(a, "EventAccess", async () => {
          await b.eventAccess.update({
            where: { userId_eventId: { userId: targetId, eventId } },
            data: { accessLevel: AccessLevel.ORGANIZER },
          });
          await b.eventAccess.delete({ where: { userId_eventId: { userId: hostId, eventId } } });
        }),
      );

      const attempt =
        action === "demote"
          ? late.updateUserAccessLevel(eventId, hostId, targetId, AccessLevel.VIEWER)
          : late.removeUserFromEvent(eventId, hostId, targetId);

      expect(await failureOf(attempt)).toBe("LAST_ORGANIZER");
      const current = await a.eventAccess.findUniqueOrThrow({
        where: { userId_eventId: { userId: targetId, eventId } },
      });
      expect(current.accessLevel).toBe(AccessLevel.ORGANIZER);
    },
  );

  it.each([AccessLevel.PARTICIPANT, AccessLevel.ORGANIZER])(
    "answers 404 to removing a %s from an event that was deleted first",
    async (role) => {
      const [hostId, targetId] = [await newUser(), await newUser()];
      const eventId = await newEvent([hostId]);
      await addMember(a, eventId, targetId, role);
      const late = serviceOn(
        a,
        changedAfterRead(a, "EventAccess", () => b.event.delete({ where: { id: eventId } })),
      );

      expect(await failureOf(late.removeUserFromEvent(eventId, hostId, targetId))).toBeInstanceOf(NotFoundException);
    },
  );

  describe("removing a member with their photos while the event changes", () => {
    const closeTime = () => ({ galleryClosesAt: new Date(Date.now() - HOUR_MS) });
    const removeAfter = async (change?: () => object) => {
      const [hostId, memberId] = [await newUser(), await newUser()];
      const eventId = await newEvent([hostId]);
      await addMember(a, eventId, memberId, AccessLevel.PARTICIPANT);
      await createPhoto(a, eventId, memberId);
      const late = serviceOn(
        a,
        changedAfterRead(a, "EventAccess", async () => {
          if (change) await b.event.update({ where: { id: eventId }, data: change() });
        }),
      );
      const outcome = await failureOf(late.removeUserFromEvent(eventId, hostId, memberId, "DELETE"));
      const [photos, members] = await Promise.all([
        a.photo.count({ where: { eventId } }),
        a.eventAccess.count({ where: { eventId, userId: memberId } }),
      ]);
      return { outcome, photos, members };
    };

    it("deletes them when nothing changed", async () => {
      expect(await removeAfter()).toEqual({ outcome: "succeeded", photos: 0, members: 0 });
    });

    it("removes them and keeps their photos when the gallery closed first", async () => {
      expect(await removeAfter(closeTime)).toEqual({ outcome: "succeeded", photos: 1, members: 0 });
    });

    it("changes nothing when a review started first", async () => {
      expect(await removeAfter(() => ({ underReviewAt: new Date() }))).toEqual({
        outcome: "EVENT_UNDER_REVIEW",
        photos: 1,
        members: 1,
      });
    });
  });

  describe("leaving with your photos while the event changes", () => {
    const leaveAfter = async (change?: () => object) => {
      const [hostId, memberId] = [await newUser(), await newUser()];
      const eventId = await newEvent([hostId]);
      await addMember(a, eventId, memberId, AccessLevel.PARTICIPANT);
      await createPhoto(a, eventId, memberId);
      const late = serviceOn(
        a,
        changedAfterRead(a, "Event", async () => {
          if (change) await b.event.update({ where: { id: eventId }, data: change() });
        }),
      );
      const outcome = await failureOf(late.leaveEvent(eventId, memberId, "DELETE"));
      const [photos, members] = await Promise.all([
        a.photo.count({ where: { eventId } }),
        a.eventAccess.count({ where: { eventId, userId: memberId } }),
      ]);
      return { outcome, photos, members };
    };

    it("deletes them when nothing changed", async () => {
      expect(await leaveAfter()).toEqual({ outcome: "succeeded", photos: 0, members: 0 });
    });

    it("leaves and keeps them when the gallery closed first", async () => {
      expect(await leaveAfter(() => ({ galleryClosesAt: new Date(Date.now() - HOUR_MS) }))).toEqual({
        outcome: "succeeded",
        photos: 1,
        members: 0,
      });
    });

    it("still deletes them when a review started first: they are the member's own", async () => {
      expect(await leaveAfter(() => ({ underReviewAt: new Date() }))).toEqual({
        outcome: "succeeded",
        photos: 0,
        members: 0,
      });
    });
  });

  it("lets an organizer delete the event while another removes a member", async () => {
    const [first, second, targetId] = [await newUser(), await newUser(), await newUser()];
    const eventId = await newEvent([first, second], { closed: true });
    await addMember(a, eventId, targetId, AccessLevel.PARTICIPANT);
    let deleted: Promise<unknown> = Promise.resolve();
    // The membership is gone, the ban isn't written yet.
    const removing = changedAfter(a, "EventAccess", "deleteMany", async () => {
      deleted = failureOf(serviceOn(b).delete(eventId, second));
      await untilOneWaits(a);
    });

    expect(await failureOf(serviceOn(a, removing).removeUserFromEvent(eventId, first, targetId))).toBe("succeeded");
    expect(await deleted).toBe("succeeded");
  });

  it("lets an organizer delete the event while another makes a member a viewer", async () => {
    const [first, second, targetId] = [await newUser(), await newUser(), await newUser()];
    const eventId = await newEvent([first, second], { closed: true });
    await addMember(a, eventId, targetId, AccessLevel.PARTICIPANT);
    let deleted: Promise<unknown> = Promise.resolve();
    // The role is changed, what remembers it isn't written yet.
    const changing = changedAfter(a, "EventAccess", "update", async () => {
      deleted = failureOf(serviceOn(b).delete(eventId, second));
      await untilOneWaits(a);
    });
    const change = serviceOn(a, changing).updateUserAccessLevel(eventId, first, targetId, AccessLevel.VIEWER);

    expect(await failureOf(change)).toBe("succeeded");
    expect(await deleted).toBe("succeeded");
  });

  it("answers TARGET_NOT_A_MEMBER to removing a member whose account was deleted first", async () => {
    const [hostId, targetId] = [await newUser(), await newUser()];
    const eventId = await newEvent([hostId]);
    await addMember(a, eventId, targetId, AccessLevel.PARTICIPANT);
    const late = serviceOn(
      a,
      changedAfterRead(a, "EventAccess", () => b.user.delete({ where: { id: targetId } })),
    );

    expect(await failureOf(late.removeUserFromEvent(eventId, hostId, targetId))).toBe("TARGET_NOT_A_MEMBER");
  });

  it("answers NOT_A_MEMBER, not LAST_ORGANIZER, to the only organizer leaving an event that was deleted first", async () => {
    const hostId = await newUser();
    const eventId = await newEvent([hostId]);
    const late = serviceOn(
      a,
      changedAfterRead(a, "Event", () => b.event.delete({ where: { id: eventId } })),
    );

    expect(await failureOf(late.leaveEvent(eventId, hostId))).toBe("NOT_A_MEMBER");
  });

  it("refuses to delete an event while its suspension is being written", async () => {
    const hostId = await newUser();
    const eventId = await newEvent([hostId], { closed: true });
    let suspended!: Promise<unknown>;
    const late = serviceOn(
      a,
      changedAfterRead(
        a,
        "Event",
        () =>
          new Promise<void>((written) => {
            // Written but not committed until later: the delete has to wait for the row, not read around it.
            suspended = b.$transaction(async (tx) => {
              await tx.event.update({ where: { id: eventId }, data: { suspendedAt: new Date() } });
              written();
              await new Promise((resolve) => setTimeout(resolve, 300));
            });
          }),
      ),
    );

    expect(await failureOf(late.delete(eventId, hostId))).toBe("EVENT_SUSPENDED");
    await suspended;
    expect(await a.event.count({ where: { id: eventId } })).toBe(1);
  });

  describe("deleting an event that was ended, before its gallery closes", () => {
    const stillThere = async (eventId: string) => (await a.event.count({ where: { id: eventId } })) === 1;

    it("deletes it when it has no photos", async () => {
      const hostId = await newUser();
      const eventId = await newEvent([hostId], { ended: true });

      expect(await failureOf(serviceOn(a).delete(eventId, hostId))).toBe("succeeded");
      expect(await stillThere(eventId)).toBe(false);
    });

    it.each<[string, { status?: PhotoStatus; reported?: boolean }]>([
      ["finished", {}],
      ["still uploading", { status: PhotoStatus.PENDING }],
      ["reported", { reported: true }],
    ])("answers EVENT_STILL_ACTIVE while a photo is left that is %s", async (_, { status, reported }) => {
      const [hostId, guestId] = [await newUser(), await newUser()];
      const eventId = await newEvent([hostId], { ended: true });
      const photoId = await createPhoto(a, eventId, guestId, status && { status });
      if (reported) {
        const report = { eventId, eventTitle: "Db test", reporterId: hostId, reportedUserId: guestId, photoId };
        await a.report.create({
          data: { ...report, targetType: ReportTargetType.PHOTO, reason: ReportReason.SPAM },
        });
      }

      expect(await failureOf(serviceOn(a).delete(eventId, hostId))).toBe("EVENT_STILL_ACTIVE");
      expect(await stillThere(eventId)).toBe(true);
    });

    it("waits for a photo that isn't saved yet, and keeps the event", async () => {
      const hostId = await newUser();
      const eventId = await newEvent([hostId], { ended: true });
      let added!: Promise<unknown>;
      const late = serviceOn(
        a,
        changedAfterRead(
          a,
          "Event",
          () =>
            new Promise<void>((written) => {
              added = b.$transaction(async (tx) => {
                await createPhoto(tx as PrismaClient, eventId, hostId, { status: PhotoStatus.PENDING });
                written();
                await untilOneWaits(a);
              });
            }),
        ),
      );

      expect(await failureOf(late.delete(eventId, hostId))).toBe("EVENT_STILL_ACTIVE");
      await added;
      expect(await a.photo.count({ where: { eventId } })).toBe(1);
    });

    it("keeps it when it is open again by the time it is locked", async () => {
      const hostId = await newUser();
      const eventId = await newEvent([hostId], { ended: true });
      const reopened = changedAfterRead(a, "Event", () =>
        b.event.update({ where: { id: eventId }, data: { deactivatedAt: null } }),
      );

      expect(await failureOf(serviceOn(a, reopened).delete(eventId, hostId))).toBe("EVENT_STILL_ACTIVE");
      expect(await stillThere(eventId)).toBe(true);
    });

    it("lets no photo in once it has looked for them", async () => {
      const hostId = await newUser();
      const eventId = await newEvent([hostId], { ended: true });
      let adding!: Promise<unknown>;
      const deleting = changedAfter(a, "Photo", "findMany", async () => {
        adding = createPhoto(b, eventId, hostId).then(
          () => "added",
          (error: unknown) => (isForeignKeyViolation(error) ? "refused" : error),
        );
        await untilOneWaits(b);
      });

      expect(await failureOf(serviceOn(a, deleting).delete(eventId, hostId))).toBe("succeeded");
      expect(await adding).toBe("refused");
    });
  });

  it("answers NOT_A_MEMBER to a member who leaves after an organizer removed them", async () => {
    const [hostId, memberId] = [await newUser(), await newUser()];
    const eventId = await newEvent([hostId]);
    await addMember(a, eventId, memberId, AccessLevel.PARTICIPANT);
    const late = serviceOn(
      a,
      changedAfterRead(a, "Event", () => serviceOn(b).removeUserFromEvent(eventId, hostId, memberId)),
    );

    expect(await failureOf(late.leaveEvent(eventId, memberId))).toBe("NOT_A_MEMBER");
  });

  it("answers NOT_A_MEMBER, not LAST_ORGANIZER, to the second of two leaves by one organizer", async () => {
    const [staying, leaving] = [await newUser(), await newUser()];
    const eventId = await newEvent([staying, leaving]);
    const late = serviceOn(
      a,
      changedAfterRead(a, "Event", () => serviceOn(b).leaveEvent(eventId, leaving)),
    );

    expect(await failureOf(late.leaveEvent(eventId, leaving))).toBe("NOT_A_MEMBER");
    expect(await a.eventAccess.count({ where: { eventId, accessLevel: AccessLevel.ORGANIZER } })).toBe(1);
  });

  it.each([AccessLevel.PARTICIPANT, AccessLevel.ORGANIZER])(
    "answers TARGET_NOT_A_MEMBER to a role change for a target who was a %s and just left",
    async (role) => {
      const [hostId, targetId] = [await newUser(), await newUser()];
      const eventId = await newEvent([hostId]);
      await addMember(a, eventId, targetId, role);
      const late = serviceOn(
        a,
        changedAfterRead(a, "EventAccess", () => serviceOn(b).leaveEvent(eventId, targetId)),
      );

      const change = late.updateUserAccessLevel(eventId, hostId, targetId, AccessLevel.VIEWER);

      expect(await failureOf(change)).toBe("TARGET_NOT_A_MEMBER");
    },
  );

  describe("a member whose account is being deleted", () => {
    const startDeletion = (id: string) => b.user.update({ where: { id }, data: { deletionStartedAt: new Date() } });
    const roleOf = async (eventId: string, userId: string) =>
      (await a.eventAccess.findUniqueOrThrow({ where: { userId_eventId: { userId, eventId } } })).accessLevel;

    it.each<[string, boolean]>([
      ["already started", false],
      ["starts while the request runs", true],
    ])("keeps their role when the deletion %s", async (_, meanwhile) => {
      const [hostId, targetId] = [await newUser(), await newUser()];
      const eventId = await newEvent([hostId]);
      await addMember(a, eventId, targetId, AccessLevel.PARTICIPANT);
      if (!meanwhile) await startDeletion(targetId);
      const service = meanwhile
        ? serviceOn(
            a,
            changedAfterRead(a, "EventAccess", () => startDeletion(targetId)),
          )
        : serviceOn(a);

      const change = service.updateUserAccessLevel(eventId, hostId, targetId, AccessLevel.ORGANIZER);

      expect(await failureOf(change)).toBe("TARGET_NOT_A_MEMBER");
      expect(await roleOf(eventId, targetId)).toBe(AccessLevel.PARTICIPANT);
    });

    it("does not count as the organizer who stays", async () => {
      const [hostId, leavingId, memberId] = [await newUser(), await newUser(), await newUser()];
      const eventId = await newEvent([hostId, leavingId]);
      await addMember(a, eventId, memberId, AccessLevel.PARTICIPANT);
      await startDeletion(leavingId);

      expect(await failureOf(serviceOn(a).leaveEvent(eventId, hostId))).toBe("LAST_ORGANIZER");

      await serviceOn(a).updateUserAccessLevel(eventId, hostId, memberId, AccessLevel.ORGANIZER);
      expect(await failureOf(serviceOn(a).leaveEvent(eventId, hostId))).toBe("succeeded");
      expect(await roleOf(eventId, memberId)).toBe(AccessLevel.ORGANIZER);
    });

    it("can still be removed, with a ban", async () => {
      const [hostId, targetId] = [await newUser(), await newUser()];
      const eventId = await newEvent([hostId]);
      await addMember(a, eventId, targetId, AccessLevel.PARTICIPANT);
      await startDeletion(targetId);

      await serviceOn(a).removeUserFromEvent(eventId, hostId, targetId);

      expect(await a.eventBan.count({ where: { eventId, userId: targetId } })).toBe(1);
    });
  });
});
