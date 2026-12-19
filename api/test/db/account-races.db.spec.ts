/**
 * Account changes that meet another request, against a real Postgres: a
 * deletion next to an organizer or the next organizer leaving, a deletion next
 * to an upload being confirmed, and the same profile change sent twice. Opt-in
 * locally:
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
import { ImageUploadService } from "src/images/image-upload.service";
import { AccountDeletionOutboxService } from "src/users/account-deletion-outbox.service";
import { AccountDeletionPrepService } from "src/users/account-deletion-prep.service";
import { UserAvatarService } from "src/users/user-avatar.service";
import { UsersService } from "src/users/users.service";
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
      quietLogger() as never,
    );
  const prepOn = (prisma: unknown) =>
    new AccountDeletionPrepService(
      prisma as never,
      new AccountDeletionOutboxService(prisma as never, {} as never, {} as never, {} as never, quietLogger() as never),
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
      new UserAvatarService(
        prisma as never,
        new UsersService(
          prisma as never,
          {} as never,
          {} as never,
          {} as never,
          {} as never,
          {} as never,
          quietLogger() as never,
        ),
        imagesOn(),
        quietLogger() as never,
      );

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
