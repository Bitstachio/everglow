/**
 * The days list against a real Postgres, next to the photo list it counts:
 * for each day it returns, the list with createdAfter / createdBefore at that
 * day's first and last millisecond in the same zone (what the app sends) has
 * exactly that many photos. Reports, blocks and unconfirmed uploads are in
 * the data, so the visibility filters every other suite mocks run for real.
 * Opt-in, and not in CI:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db
 *
 * Point it at a database with every migration applied (prisma migrate deploy).
 * It creates its own users and events and deletes them afterwards.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { randomUUID } from "crypto";
import { AccessLevel, PhotoStatus, PrismaClient, ReportReason, ReportTargetType } from "generated/prisma/client";
import { DateTime } from "luxon";
import { AbilityFactory } from "src/casl/ability.factory";
import { MAX_PAGE_SIZE } from "src/common/pagination/pagination.constants";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { buildPhotoS3Key } from "src/photos/photos.constants";
import { PhotosService } from "src/photos/photos.service";

const url = process.env.DB_TEST_DATABASE_URL;
// Under "dbtest|", so the notifications suite's empty-database guard and cleanup cover leftovers of a killed run.
const SUB_PREFIX = "dbtest|days|";

if (!url) {
  console.warn("Skipped the photo days suite: set DB_TEST_DATABASE_URL to a migrated Postgres database to run it.");
}
const describeDb = url ? describe : describe.skip;

const quietLogger = () => ({
  setContext: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
});

describeDb("photo days against Postgres", () => {
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: url as string }) });
  const service = new PhotosService(
    client as never,
    new AbilityFactory(client as never),
    { getPresignedDownloadUrl: jest.fn(() => Promise.resolve("https://signed")) } as never,
    {} as never,
    new PhotoVisibilityService(client as never),
    {} as never,
    {} as never,
    quietLogger() as never,
  );
  // Set before anything is created, so a failed setup can never leave the cleanup without a filter.
  const eventId = randomUUID();
  let viewerId: string;
  let uploaderId: string;
  let blockedId: string;

  const createMember = async (accessLevel: AccessLevel) => {
    const id = randomUUID();
    await client.user.create({
      data: {
        id,
        providerSub: `${SUB_PREFIX}${id}`,
        details: { create: { username: `days${id.slice(0, 8)}`, name: "Days" } },
      },
    });
    await client.eventAccess.create({ data: { userId: id, eventId, accessLevel } });
    return id;
  };

  const photo = async (addedById: string, createdAt: string, status: PhotoStatus = PhotoStatus.READY) => {
    const id = randomUUID();
    await client.photo.create({
      data: {
        id,
        eventId,
        addedById,
        s3Key: buildPhotoS3Key(eventId, id),
        contentType: "image/jpeg",
        sizeBytes: 1024,
        status,
        createdAt: new Date(createdAt),
      },
    });
    return id;
  };

  /** How many photos the list returns for the caller between a day's first and last millisecond in `zone`. */
  const listedOn = async (callerId: string, date: string, zone: string, addedById?: string[]) => {
    const day = DateTime.fromISO(date, { zone });
    const page = await service.listPhotos(eventId, callerId, {
      addedById,
      createdAfter: day.startOf("day").toUTC().toISO()!,
      createdBefore: day.endOf("day").toUTC().toISO()!,
      limit: MAX_PAGE_SIZE,
    });
    expect(page.nextCursor).toBeNull();
    return page.items.length;
  };

  beforeAll(async () => {
    const plan = await client.plan.findFirstOrThrow({ where: { code: "FREE" }, orderBy: { version: "desc" } });
    await client.event.create({
      data: {
        id: eventId,
        title: "Days",
        date: new Date("2026-10-30T00:00:00.000Z"),
        invitationUrl: `dbtest-days-${eventId}`,
        planId: plan.id,
        timezone: "America/Toronto",
        galleryOpensAt: new Date("2026-10-30T04:00:00.000Z"),
      },
    });
    viewerId = await createMember(AccessLevel.VIEWER);
    uploaderId = await createMember(AccessLevel.PARTICIPANT);
    blockedId = await createMember(AccessLevel.PARTICIPANT);
    await client.userBlock.create({ data: { blockerId: viewerId, blockedId } });

    // Around Toronto's daylight-saving change (06:00 UTC on 1 Nov 2026) and UTC midnight.
    await photo(uploaderId, "2026-10-31T12:00:00.000Z");
    await photo(uploaderId, "2026-11-01T03:59:59.999Z");
    await photo(uploaderId, "2026-11-01T04:00:00.000Z");
    await photo(uploaderId, "2026-11-01T23:30:00.000Z");
    await photo(uploaderId, "2026-11-02T04:59:59.999Z");
    await photo(uploaderId, "2026-11-02T05:00:00.000Z");
    await photo(uploaderId, "2026-11-03T15:00:00.000Z");
    // Hidden from the viewer: someone they blocked, an upload not yet confirmed, and a photo they reported.
    await photo(blockedId, "2026-11-01T12:00:00.000Z");
    await photo(uploaderId, "2026-11-04T15:00:00.000Z", PhotoStatus.PENDING);
    const reported = await photo(uploaderId, "2026-11-05T15:00:00.000Z");
    await client.report.create({
      data: {
        eventId,
        eventTitle: "Days",
        reporterId: viewerId,
        targetType: ReportTargetType.PHOTO,
        photoId: reported,
        reason: ReportReason.SPAM,
      },
    });
  });

  afterAll(async () => {
    await client.report.deleteMany({ where: { eventId } });
    await client.event.deleteMany({ where: { id: eventId } });
    await client.user.deleteMany({ where: { providerSub: { startsWith: SUB_PREFIX } } });
    await client.$disconnect();
  });

  it.each(["America/Toronto", "UTC", "Asia/Tokyo"])(
    "gives each day in %s the count the list returns for it",
    async (zone) => {
      const { timeZone, days } = await service.listPhotoDays(eventId, viewerId, { timeZone: zone });

      expect(timeZone).toBe(zone);
      for (const { date, count } of days) {
        expect({ date, count: await listedOn(viewerId, date, zone) }).toEqual({ date, count });
      }
      // Every photo the list has falls on one of the days.
      const total = days.reduce((sum, day) => sum + day.count, 0);
      expect(total).toBe((await service.listPhotos(eventId, viewerId, { limit: MAX_PAGE_SIZE })).items.length);
      expect(total).toBe(7);
    },
  );

  it("counts in the event's zone by default, splitting days at local midnight across the clock change", async () => {
    await expect(service.listPhotoDays(eventId, viewerId, {})).resolves.toEqual({
      timeZone: "America/Toronto",
      days: [
        { date: "2026-11-03", count: 1 },
        { date: "2026-11-02", count: 1 },
        { date: "2026-11-01", count: 3 },
        { date: "2026-10-31", count: 2 },
      ],
    });
  });

  it("shows the organizer what members don't see, and follows the uploader filter", async () => {
    const organizerId = await createMember(AccessLevel.ORGANIZER);

    // The blocked member's photo and the reported one are back; the unconfirmed upload never counts.
    const { days } = await service.listPhotoDays(eventId, organizerId, {});
    expect(days.reduce((sum, day) => sum + day.count, 0)).toBe(9);

    const { days: blockedDays } = await service.listPhotoDays(eventId, organizerId, { addedById: [blockedId] });
    expect(blockedDays).toEqual([{ date: "2026-11-01", count: 1 }]);
    expect(await listedOn(organizerId, "2026-11-01", "America/Toronto", [blockedId])).toBe(1);
    // The viewer blocked them, so for the viewer that uploader has no days at all.
    await expect(service.listPhotoDays(eventId, viewerId, { addedById: [blockedId] })).resolves.toEqual({
      timeZone: "America/Toronto",
      days: [],
    });
  });
});
