/**
 * Which photos a member sees across a block, against a real Postgres: the unit
 * suite only checks the filter's shape. Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 */
import { AccessLevel } from "generated/prisma/client";
import { eventForPhotoVisibilityInclude } from "src/moderation/moderation.types";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { addMember, cleanUp, createEvent, createPhoto, createUser, describeDbSuite, newClient } from "./helpers";

const SUB_PREFIX = "dbtest|visibility|";

const describeDb = describeDbSuite("photo visibility");

describeDb("photo visibility against Postgres", () => {
  const client = newClient();
  const service = new PhotoVisibilityService(client as never);
  const eventIds: string[] = [];

  afterAll(async () => {
    await cleanUp(client, eventIds, SUB_PREFIX);
    await client.$disconnect();
  });

  it("hides photos across a block in either direction, and keeps those whose uploader is gone", async () => {
    const [host, member, blocked, blocker, stranger, gone] = await Promise.all(
      Array.from({ length: 6 }, () => createUser(client, SUB_PREFIX)),
    );
    const eventId = await createEvent(client);
    eventIds.push(eventId);
    await addMember(client, eventId, host, AccessLevel.ORGANIZER);
    for (const id of [member, blocked, blocker, stranger, gone]) {
      await addMember(client, eventId, id, AccessLevel.PARTICIPANT);
    }
    await client.userBlock.createMany({
      data: [
        { blockerId: member, blockedId: blocked },
        { blockerId: blocker, blockedId: member },
        // Someone else's block changes nothing for this member.
        { blockerId: stranger, blockedId: host },
      ],
    });
    const photoOf = new Map<string, string>();
    for (const id of [host, member, blocked, blocker, stranger, gone]) {
      photoOf.set(id, await createPhoto(client, eventId, id));
    }
    await client.user.delete({ where: { id: gone } });

    const seenBy = async (callerId: string): Promise<string[]> => {
      const event = await client.event.findUniqueOrThrow({
        where: { id: eventId },
        include: eventForPhotoVisibilityInclude(callerId),
      });
      const photos = await client.photo.findMany({
        where: { AND: [{ eventId }, await service.whereVisibleTo(callerId, event)] },
      });
      return photos.map((photo) => photo.id).sort();
    };
    const photosOf = (...ids: string[]) => ids.map((id) => photoOf.get(id)!).sort();

    expect(await seenBy(member)).toEqual(photosOf(host, member, stranger, gone));
    expect(await seenBy(blocked)).toEqual(photosOf(host, blocked, blocker, stranger, gone));
    expect(await seenBy(host)).toEqual(photosOf(host, member, blocked, blocker, stranger, gone));
    const asMember = await client.event.findUniqueOrThrow({
      where: { id: eventId },
      include: eventForPhotoVisibilityInclude(member),
    });
    expect((await service.countVisibleTo(member, [asMember])).get(eventId)).toBe(4);
    expect([...(await service.countVisibleByUploader(member, eventId)).keys()].sort()).toEqual(
      [host, member, stranger].sort(),
    );
  });
});
