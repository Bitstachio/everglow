/**
 * Account changes that meet another request, against a real Postgres: a
 * deletion or a suspension next to an organizer or the next organizer leaving,
 * a deletion next to an upload being confirmed, and the same profile change
 * sent twice. Opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own users and events and deletes them afterwards. S3 and the
 * logger are stubs.
 */
import { NotFoundException } from "@nestjs/common";
import { randomUUID } from "crypto";
import { AccessLevel, AccountDeletionPhotoPolicy, PhotoStatus } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EventCoverService } from "src/events/event-cover.service";
import { EventsService } from "src/events/events.service";
import { lockOrganizers } from "src/events/last-organizer";
import { ImageUploadService } from "src/images/image-upload.service";
import { PlatformEnforcementService } from "src/moderation/platform/platform-enforcement.service";
import { lockEvents } from "src/moderation/report-closure";
import { AccountDeletionOutboxService } from "src/users/account-deletion-outbox.service";
import { AccountDeletionPrepService } from "src/users/account-deletion-prep.service";
import { hashProviderSub } from "src/users/deleted-provider-sub";
import { UserAvatarService } from "src/users/user-avatar.service";
import { UsersService } from "src/users/users.service";
import {
  accountAsShown,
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

// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|accountraces|";

describeDbSuite("account races")("account races against Postgres", () => {
  const a = newClient();
  const b = newClient();
  const eventIds: string[] = [];
  const userIds: string[] = [];

  const newUser = async () => {
    const id = await createUser(a, SUB_PREFIX);
    userIds.push(id);
    return id;
  };
  const newEvent = async (organizerIds: string[]) => {
    const id = await createEvent(a, { creatorId: organizerIds[0] });
    eventIds.push(id);
    for (const userId of organizerIds) await addMember(a, id, userId, AccessLevel.ORGANIZER);
    return id;
  };
  const eventsOn = (prisma: unknown) =>
    new EventsService(
      prisma as never,
      new AbilityFactory(prisma as never),
      { purgeObjects: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      { kick: jest.fn() } as never,
      quietLogger() as never,
    );
  const prepOn = (prisma: unknown) =>
    new AccountDeletionPrepService(
      prisma as never,
      new AccountDeletionOutboxService(prisma as never, {} as never, {} as never, {} as never, quietLogger() as never),
      quietLogger() as never,
    );
  const enforcementOn = (prisma: unknown) =>
    new PlatformEnforcementService(prisma as never, {} as never, {} as never, {} as never, quietLogger() as never);
  const suspend = (prisma: unknown, id: string) => enforcementOn(prisma).suspendUser(id, randomUUID());
  const isSuspended = async (eventId: string) =>
    (await a.event.findUniqueOrThrow({ where: { id: eventId } })).suspendedAt !== null;
  const usersOn = (prisma: unknown) =>
    new UsersService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      quietLogger() as never,
    );
  const startDeletion = (id: string) => b.user.update({ where: { id }, data: { deletionStartedAt: new Date() } });
  /** Starts `change` and gives it up to 200 ms: it may have to wait for a lock the request under test holds. */
  const meanwhile = (change: () => Promise<unknown>, started: Promise<unknown>[]) => () => {
    const running = outcomeOf(change());
    started.push(running);
    return Promise.race([running, new Promise((resolve) => setTimeout(resolve, 200))]);
  };
  const organizersLeft = (eventId: string, deletedId: string) =>
    a.eventAccess.count({ where: { eventId, accessLevel: AccessLevel.ORGANIZER, userId: { not: deletedId } } });

  const reset = async () => {
    await a.accountDeletionOutbox.deleteMany({ where: { userId: { in: userIds.splice(0) } } });
    await cleanUp(a, eventIds.splice(0), SUB_PREFIX);
  };

  beforeAll(() => Promise.all([a.$connect(), b.$connect()]));
  afterEach(reset);
  afterAll(() => Promise.all([a.$disconnect(), b.$disconnect()]));

  it("deletes an account while an organizer removes it from an event, and carries the ban", async () => {
    const [hostId, memberId] = [await newUser(), await newUser()];
    const eventId = await newEvent([hostId]);
    await addMember(a, eventId, memberId, AccessLevel.PARTICIPANT);
    const claimed = await a.user.update({
      where: { id: memberId },
      data: { deletionStartedAt: new Date(), auth0DeletedAt: new Date() },
    });
    const providerSubHash = hashProviderSub(claimed.providerSub);
    const users = new UsersService(
      b as never,
      {} as never,
      prepOn(b) as never,
      {} as never,
      {} as never,
      { drain: jest.fn() } as never,
      quietLogger() as never,
    );
    let deleted: Promise<unknown> = Promise.resolve();
    // The membership is gone, the ban isn't written yet.
    const removing = changedAfter(a, "EventAccess", "deleteMany", async () => {
      deleted = users.completeAccountDeletion(claimed as never).catch((error: unknown) => error);
      await untilOneWaits(a);
    });

    expect(await outcomeOf(eventsOn(removing).removeUserFromEvent(eventId, hostId, memberId))).toBe("succeeded");
    expect(await deleted).toBe("deleted");
    expect(await a.carriedBan.count({ where: { providerSubHash, eventId } })).toBe(1);
    await a.deletedProviderSub.deleteMany({ where: { providerSubHash } });
  });

  describe("an organizer deleting their account", () => {
    it("hands the event over when the other organizer leaves at the same moment", async () => {
      const [deleting, leaving, member] = [await newUser(), await newUser(), await newUser()];
      const eventId = await newEvent([deleting, leaving]);
      await addMember(a, eventId, member, AccessLevel.PARTICIPANT);
      const started: Promise<unknown>[] = [];
      const deletion = async () => {
        await startDeletion(deleting);
        await prepOn(b).prepareRelatedData(deleting, AccountDeletionPhotoPolicy.KEEP);
      };
      // The leave has counted the deleting organizer as the one who stays.
      const leave = eventsOn(changedAfter(a, "EventAccess", "count", meanwhile(deletion, started)));

      expect(await outcomeOf(leave.leaveEvent(eventId, leaving))).toBe("succeeded");
      expect(await started[0]).toBe("succeeded");
      expect(await organizersLeft(eventId, deleting)).toBe(1);
    });

    it("keeps the member who was just made organizer from leaving", async () => {
      const [deleting, member] = [await newUser(), await newUser()];
      const eventId = await newEvent([deleting]);
      await addMember(a, eventId, member, AccessLevel.PARTICIPANT);
      const handOver = async () => {
        await startDeletion(deleting);
        await prepOn(b).prepareRelatedData(deleting, AccountDeletionPhotoPolicy.KEEP);
      };
      const leave = eventsOn(changedAfter(a, "Event", "findUnique", handOver));

      expect(await outcomeOf(leave.leaveEvent(eventId, member))).toBe("LAST_ORGANIZER");
      expect(await organizersLeft(eventId, deleting)).toBe(1);
    });

    it("finishes when the member it hands the event to leaves at the same moment", async () => {
      const [deleting, member] = [await newUser(), await newUser()];
      const eventId = await newEvent([deleting]);
      await addMember(a, eventId, member, AccessLevel.PARTICIPANT);
      await startDeletion(deleting);
      const started: Promise<unknown>[] = [];
      const leave = () => eventsOn(b).leaveEvent(eventId, member);
      const prep = prepOn(changedAfter(a, "EventAccess", "findFirst", meanwhile(leave, started)));

      expect(await outcomeOf(prep.prepareRelatedData(deleting, AccountDeletionPhotoPolicy.KEEP))).toBe("succeeded");
      expect(await started[0]).toBe("LAST_ORGANIZER");
      expect(await organizersLeft(eventId, deleting)).toBe(1);
    });
  });

  describe("a suspended organizer", () => {
    it("takes along only the events they organize that nobody else can run", async () => {
      const [organizer, working, suspended, leaving] = [
        await newUser(),
        await newUser(),
        await newUser(),
        await newUser(),
      ];
      const earlier = new Date("2026-01-01T00:00:00Z");
      await a.user.update({ where: { id: suspended }, data: { suspendedAt: earlier } });
      await startDeletion(leaving);
      const joined = async (organizerId: string, accessLevel: AccessLevel) => {
        const id = await newEvent([organizerId]);
        await addMember(a, id, organizer, accessLevel);
        return id;
      };

      const taken = {
        alone: await newEvent([organizer]),
        withSuspended: await newEvent([organizer, suspended]),
        withLeaving: await newEvent([organizer, leaving]),
      };
      const kept = {
        withWorking: await newEvent([organizer, working]),
        withBoth: await newEvent([organizer, suspended, working]),
        // Nobody can run these either, but this suspension didn't cause it.
        asParticipant: await joined(suspended, AccessLevel.PARTICIPANT),
        asViewer: await joined(leaving, AccessLevel.VIEWER),
        notTheirs: await newEvent([suspended]),
      };
      const before = await newEvent([organizer]);
      await a.event.update({ where: { id: before }, data: { suspendedAt: earlier } });

      await suspend(a, organizer);

      for (const [name, id] of Object.entries(taken)) expect([name, await isSuspended(id)]).toEqual([name, true]);
      for (const [name, id] of Object.entries(kept)) expect([name, await isSuspended(id)]).toEqual([name, false]);
      const untouched = await a.event.findUniqueOrThrow({ where: { id: before } });
      expect(untouched.suspendedAt).toEqual(earlier);
    });

    it("does not count as the one who stays, until the suspension is lifted", async () => {
      const [suspended, leaving] = [await newUser(), await newUser()];
      const eventId = await newEvent([suspended, leaving]);
      await suspend(a, suspended);

      expect(await isSuspended(eventId)).toBe(false);
      expect(await outcomeOf(eventsOn(a).leaveEvent(eventId, leaving))).toBe("LAST_ORGANIZER");

      await enforcementOn(a).unsuspendUser(suspended, randomUUID(), await accountAsShown(b, suspended));
      expect(await outcomeOf(eventsOn(a).leaveEvent(eventId, leaving))).toBe("succeeded");
    });

    it("leaves the event suspended once the other organizer is suspended too, until it is restored", async () => {
      const [first, second] = [await newUser(), await newUser()];
      const eventId = await newEvent([first, second]);

      await suspend(a, first);
      expect(await isSuspended(eventId)).toBe(false);
      await suspend(a, second);
      expect(await isSuspended(eventId)).toBe(true);

      await enforcementOn(a).unsuspendUser(second, randomUUID(), await accountAsShown(b, second));
      expect(await isSuspended(eventId)).toBe(true);
    });

    it("leaves the event suspended when both organizers are suspended at once", async () => {
      const [first, second] = [await newUser(), await newUser()];
      const eventId = await newEvent([first, second]);
      const late = changedAfter(a, "EventAccess", "findMany", () => suspend(b, second));

      expect(await outcomeOf(suspend(late, first))).toBe("succeeded");
      expect(await isSuspended(eventId)).toBe(true);
    });

    it("leaves the event suspended when the other organizer leaves at the same moment", async () => {
      const [suspended, leaving] = [await newUser(), await newUser()];
      const eventId = await newEvent([suspended, leaving]);
      const started: Promise<unknown>[] = [];
      // The leave has counted the organizer being suspended as the one who stays.
      const leave = eventsOn(
        changedAfter(
          a,
          "EventAccess",
          "count",
          meanwhile(() => suspend(b, suspended), started),
        ),
      );

      expect(await outcomeOf(leave.leaveEvent(eventId, leaving))).toBe("succeeded");
      expect(await started[0]).toBe("succeeded");
      expect(await isSuspended(eventId)).toBe(true);
    });

    describe("in an event that is suspended after its gallery closed", () => {
      const keptEvent = async (memberIds: string[]) => {
        const eventId = await newEvent([memberIds[0]]);
        for (const id of memberIds.slice(1)) await addMember(a, eventId, id, AccessLevel.PARTICIPANT);
        for (const id of memberIds) await createPhoto(a, eventId, id);
        const closed = new Date(Date.now() - 60_000);
        const data = { suspendedAt: closed, galleryClosesAt: closed, galleryClosedAt: closed };
        await a.event.update({ where: { id: eventId }, data });
        return eventId;
      };
      const deleting = async (id: string, policy: AccountDeletionPhotoPolicy) => {
        await startDeletion(id);
        return (await prepOn(a).prepareRelatedData(id, policy)).summary;
      };

      it("deletes the photos of an account that asks for it, and leaves the others'", async () => {
        const [host, member] = [await newUser(), await newUser()];
        const eventId = await keptEvent([host, member]);

        await deleting(member, AccountDeletionPhotoPolicy.DELETE);

        expect(await a.photo.findMany({ where: { eventId }, select: { addedById: true } })).toEqual([
          { addedById: host },
        ]);
      });

      it("deletes the event with the account of its only member", async () => {
        const host = await newUser();
        const eventId = await keptEvent([host]);

        expect(await deleting(host, AccountDeletionPhotoPolicy.KEEP)).toMatchObject({ eventsDeleted: 1 });
        expect(await a.event.count({ where: { id: eventId } })).toBe(0);
      });
    });

    const deleteAccount = async (prisma: unknown, id: string) => {
      await startDeletion(id);
      return prepOn(prisma).prepareRelatedData(id, AccountDeletionPhotoPolicy.KEEP);
    };

    it("does not keep an event from being handed to a member when the other organizer deletes their account", async () => {
      const [suspended, deleting, member] = [await newUser(), await newUser(), await newUser()];
      const eventId = await newEvent([suspended, deleting]);
      await addMember(a, eventId, member, AccessLevel.VIEWER);
      await suspend(a, suspended);

      const { summary } = await deleteAccount(a, deleting);

      expect(summary).toMatchObject({ eventsHandedOver: 1, eventsSuspended: 0 });
      const access = await a.eventAccess.findFirstOrThrow({ where: { eventId, userId: member } });
      expect(access.accessLevel).toBe(AccessLevel.ORGANIZER);
      expect(await isSuspended(eventId)).toBe(false);
    });

    it.each([AccessLevel.ORGANIZER, AccessLevel.PARTICIPANT])(
      "keeps the event, suspended, when a suspended %s is all that stays",
      async (accessLevel) => {
        const [suspended, deleting] = [await newUser(), await newUser()];
        const eventId = await newEvent([deleting]);
        await addMember(a, eventId, suspended, accessLevel);
        await suspend(a, suspended);

        const { summary } = await deleteAccount(a, deleting);

        expect(summary).toMatchObject({ eventsDeleted: 0, eventsSuspended: 1 });
        expect(await isSuspended(eventId)).toBe(true);
        expect(await organizersLeft(eventId, deleting)).toBe(1);
      },
    );

    it("leaves the event suspended when it is handed to the member at the moment they are suspended", async () => {
      const [deleting, member] = [await newUser(), await newUser()];
      const eventId = await newEvent([deleting]);
      await addMember(a, eventId, member, AccessLevel.PARTICIPANT);
      const started: Promise<unknown>[] = [];
      const picked = changedAfter(
        a,
        "EventAccess",
        "findFirst",
        meanwhile(() => suspend(b, member), started),
      );

      expect(await outcomeOf(deleteAccount(picked, deleting))).toBe("succeeded");
      expect(await started[0]).toBe("succeeded");
      expect(await isSuspended(eventId)).toBe(true);
    });
  });

  describe("the locks of many events at once", () => {
    type Lock = { key: string; granted: boolean };

    it("are taken one by one in the order of the ids, so two such changes never wait for each other", async () => {
      const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()].sort();
      let locks: Lock[] = [];
      let waiting: Promise<unknown> = Promise.resolve();

      await b.$transaction(async (holder) => {
        await lockOrganizers(holder, second);
        let pid = 0;
        waiting = a.$transaction(async (tx) => {
          [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS "pid"`;
          await lockEvents(tx, { organizers: [third, first, second], reports: [second, first] });
        });
        for (let i = 0; i < 50 && !locks.some((lock) => !lock.granted); i++) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          locks = await holder.$queryRaw<Lock[]>`
            SELECT k."key", l."granted"
            FROM pg_locks AS l
            JOIN unnest(${[first, second, third].flatMap((id) => [`event-organizers:${id}`, `event-reports:${id}`])}::text[]) AS k("key")
              ON hashtextextended(k."key", 0) = (l."classid"::bigint << 32) | l."objid"::bigint
            WHERE l."locktype" = 'advisory' AND l."pid" = ${pid}::int
            ORDER BY k."key"`;
        }
      });
      await waiting;

      expect(locks).toEqual([
        { key: `event-organizers:${first}`, granted: true },
        { key: `event-organizers:${second}`, granted: false },
        { key: `event-reports:${first}`, granted: true },
      ]);
    });
  });

  describe("lifting a deleted account's suspension by its old id", () => {
    const moderatorId = randomUUID();
    let formerUserId: string;
    let sub: string;
    let deletedAt: Date;

    const signInOn = (prisma: unknown) => usersOn(prisma).resolveByProviderSub(sub, Math.floor(Date.now() / 1000));
    const lift = (suspendedAt: Date | null = null) =>
      enforcementOn(b).unsuspendUser(formerUserId, moderatorId, { suspendedAt });
    const suspendedAtOf = async (id: string) => (await a.user.findUniqueOrThrow({ where: { id } })).suspendedAt;

    beforeEach(async () => {
      formerUserId = randomUUID();
      sub = `${SUB_PREFIX}${formerUserId}`;
      deletedAt = new Date(Date.now() - 3_600_000);
      await a.deletedProviderSub.create({
        data: { providerSubHash: hashProviderSub(sub), formerUserId, deletedAt, suspendedAt: deletedAt },
      });
    });
    afterEach(() => a.deletedProviderSub.deleteMany({ where: { providerSubHash: hashProviderSub(sub) } }));

    it("keeps it lifted when the person signs in again at the same moment", async () => {
      const created = await signInOn(changedAfter(a, "DeletedProviderSub", "findUnique", lift));

      expect(created.suspendedAt).toBeNull();
    });

    it("lifts it from the new account once the person has signed in again", async () => {
      const created = await signInOn(a);
      expect(created.suspendedAt).not.toBeNull();

      await lift();
      expect(await suspendedAtOf(created.id)).toBeNull();

      // Lifting it twice is fine.
      expect(await outcomeOf(lift())).toBe("succeeded");
    });

    it("waits for a sign-in that is moving it, and lifts it from the new account", async () => {
      const started: Promise<unknown>[] = [];
      const created = await signInOn(changedAfter(a, "DeletedProviderSub", "updateMany", meanwhile(lift, started)));

      expect(await started[0]).toBe("succeeded");
      expect(await suspendedAtOf(created.id)).toBeNull();
    });

    it("answers 404, changing nothing, when the new account was suspended for something else", async () => {
      const created = await signInOn(a);
      await lift();
      await suspend(a, created.id);

      expect(await outcomeOf(lift())).toBeInstanceOf(NotFoundException);
      expect(await suspendedAtOf(created.id)).not.toBeNull();
    });

    it("still finds the suspension a page showed from before the deletion, on the new account", async () => {
      const created = await signInOn(a);

      expect(await outcomeOf(lift(new Date(deletedAt.getTime() - 1)))).toBe("CHANGED_SINCE_SHOWN");
      expect(await suspendedAtOf(created.id)).toEqual(deletedAt);

      await lift(deletedAt);
      expect(await suspendedAtOf(created.id)).toBeNull();
    });

    it("leaves other people's suspensions alone", async () => {
      const other = await newUser();
      await suspend(a, other);
      await signInOn(a);

      await lift();

      expect(await suspendedAtOf(other)).not.toBeNull();
    });
  });

  it("never purges the file of a photo confirmed while its uploader's account is prepared for deletion", async () => {
    const [host, uploader] = [await newUser(), await newUser()];
    const eventId = await newEvent([host]);
    const photoId = await createPhoto(a, eventId, uploader, { status: PhotoStatus.PENDING });
    const confirm = () =>
      b.photo.updateMany({ where: { id: photoId, status: PhotoStatus.PENDING }, data: { status: PhotoStatus.READY } });
    const prep = prepOn(changedAfter(a, "Photo", "findMany", confirm, ({ where }) => !!where && "status" in where));

    await prep.prepareRelatedData(uploader, AccountDeletionPhotoPolicy.KEEP);

    expect((await a.photo.findUnique({ where: { id: photoId } }))?.status).toBe(PhotoStatus.READY);
    expect(await a.accountDeletionOutbox.count({ where: { userId: uploader, action: "PURGE" } })).toBe(0);
  });

  it("counts one username change when the same change is sent twice", async () => {
    const id = await newUser();
    const username = `t${id.slice(0, 8)}`;
    // One change is used up, so a second count of this one would hit the limit.
    await usersOn(a).update(id, { username: `s${id.slice(0, 8)}` });
    const second = usersOn(changedAfter(a, "User", "findUnique", () => usersOn(b).update(id, { username })));

    expect(await outcomeOf(second.update(id, { username }))).toBe("succeeded");
    expect(await a.usernameChange.count({ where: { userId: id } })).toBe(2);
  });

  describe("an image confirmed or removed twice at once", () => {
    const imagesOn = () =>
      new ImageUploadService(
        {
          headObject: () =>
            Promise.resolve({ exists: true, contentType: "image/jpeg", sizeBytes: 10, lastModified: new Date() }),
          deleteObject: () => Promise.resolve(),
        } as never,
        { preserveBeforeDelete: (keys: string[]) => Promise.resolve({ deletable: keys, retained: [] }) } as never,
        quietLogger() as never,
      );
    const coversOn = (prisma: unknown) =>
      new EventCoverService(prisma as never, eventsOn(prisma), imagesOn(), quietLogger() as never);
    const avatarsOn = (prisma: unknown) =>
      new UserAvatarService(prisma as never, usersOn(prisma), imagesOn(), quietLogger() as never);

    it("sets an event's cover and removes it without an error", async () => {
      const host = await newUser();
      const eventId = await newEvent([host]);
      const uploadId = randomUUID();
      const twice = (act: (covers: EventCoverService) => Promise<unknown>) =>
        outcomeOf(act(coversOn(changedAfter(a, "Event", "findUnique", () => act(coversOn(b))))));

      expect(await twice((covers) => covers.confirmUpload(eventId, host, uploadId))).toBe("succeeded");
      expect((await a.event.findUniqueOrThrow({ where: { id: eventId } })).coverS3Key).toContain(uploadId);
      expect(await twice((covers) => covers.remove(eventId, host))).toBe("succeeded");
      expect((await a.event.findUniqueOrThrow({ where: { id: eventId } })).coverS3Key).toBeNull();
    });

    it("sets an avatar and removes it without an error", async () => {
      const id = await newUser();
      const uploadId = randomUUID();
      const twice = (act: (avatars: UserAvatarService) => Promise<unknown>) =>
        outcomeOf(act(avatarsOn(changedAfter(a, "User", "findUnique", () => act(avatarsOn(b))))));

      expect(await twice((avatars) => avatars.confirmUpload(id, uploadId))).toBe("succeeded");
      expect(await twice((avatars) => avatars.remove(id))).toBe("succeeded");
      expect((await a.userDetails.findUniqueOrThrow({ where: { userId: id } })).avatarS3Key).toBeNull();
    });

    it("still refuses a different cover confirmed at the same time", async () => {
      const host = await newUser();
      const eventId = await newEvent([host]);
      const other = () => coversOn(b).confirmUpload(eventId, host, randomUUID());
      const late = coversOn(changedAfter(a, "Event", "findUnique", other));

      expect(await outcomeOf(late.confirmUpload(eventId, host, randomUUID()))).toBe("COVER_CHANGED_CONCURRENTLY");
    });

    it("answers 404 when the event was just deleted", async () => {
      const host = await newUser();
      const eventId = await newEvent([host]);
      const late = coversOn(changedAfter(a, "Event", "findUnique", () => b.event.delete({ where: { id: eventId } })));

      expect(await outcomeOf(late.confirmUpload(eventId, host, randomUUID()))).toBeInstanceOf(NotFoundException);
    });
  });
});
