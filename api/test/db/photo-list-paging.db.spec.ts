/**
 * Paging a gallery against a real Postgres: the (createdAt, id) keyset that the
 * unit and integration suites only check as a where clause. The real
 * PhotosService, AbilityFactory and PhotoVisibilityService run on one client;
 * S3 is a stub. Runs in CI; opt-in locally:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 */
import { AccessLevel } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { PhotosService } from "src/photos/photos.service";
import {
  addMember,
  cleanUp,
  createEvent,
  createPhoto,
  createUser,
  describeDbSuite,
  newClient,
  quietLogger,
} from "./helpers";

const SUB_PREFIX = "dbtest|paging|";
const MINUTE_MS = 60 * 1000;

const describeDb = describeDbSuite("photo list paging");

describeDb("photo list paging against Postgres", () => {
  const a = newClient();
  const eventIds: string[] = [];
  let memberId: string;
  let service: PhotosService;

  beforeAll(async () => {
    memberId = await createUser(a, SUB_PREFIX);
    service = new PhotosService(
      a as never,
      new AbilityFactory(a as never),
      { getPresignedDownloadUrl: jest.fn(() => Promise.resolve("https://signed-get")) } as never,
      {} as never,
      new PhotoVisibilityService(a as never),
      {} as never,
      {} as never,
      {} as never,
      quietLogger() as never,
    );
  });

  afterAll(async () => {
    await cleanUp(a, eventIds, SUB_PREFIX);
    await a.$disconnect();
  });

  it("pages past a deleted cursor row without skipping or repeating photos, against real SQL", async () => {
    const eventId = await createEvent(a, { galleryOpensAt: new Date(Date.now() - 60 * MINUTE_MS) });
    eventIds.push(eventId);
    await addMember(a, eventId, memberId, AccessLevel.PARTICIPANT);
    // Seven photos a minute apart, newest first, except that the 2nd to 4th share
    // one upload time, so the id breaks the tie on and around the cursor.
    const base = Date.now() - 30 * MINUTE_MS;
    const minutesAgo = [0, 1, 1, 1, 4, 5, 6];
    const created = await Promise.all(
      minutesAgo.map((minutes) =>
        createPhoto(a, eventId, memberId, { createdAt: new Date(base - minutes * MINUTE_MS) }).then((id) => ({
          id,
          createdAt: base - minutes * MINUTE_MS,
        })),
      ),
    );
    const newestFirst = [...created]
      .sort((left, right) => right.createdAt - left.createdAt || (right.id < left.id ? -1 : 1))
      .map((photo) => photo.id);

    const first = await service.listPhotos(eventId, memberId, { limit: 2 });
    expect(first.items.map((photo) => photo.id)).toEqual(newestFirst.slice(0, 2));
    expect(first.nextCursor).not.toBeNull();

    // The photo the cursor points at is deleted before the next page is read.
    const cursorPhoto = newestFirst[1];
    await a.photo.delete({ where: { id: cursorPhoto } });

    const seen = first.items.map((photo) => photo.id);
    let cursor = first.nextCursor;
    while (cursor) {
      const page = await service.listPhotos(eventId, memberId, { limit: 2, cursor });
      seen.push(...page.items.map((photo) => photo.id));
      cursor = page.nextCursor;
    }

    // Every photo once, in order; the deleted one only on the page read before it went.
    expect(seen).toEqual(newestFirst);
    expect(new Set(seen).size).toBe(seen.length);
  });
});
