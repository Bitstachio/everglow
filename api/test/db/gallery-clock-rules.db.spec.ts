/**
 * Moving stored gallery schedules after a place changed its clock rules,
 * against a real Postgres. Runs in CI; opt-in locally like the other suites
 * here. The job looks at every event in the database, so assertions only look
 * at this suite's rows.
 */
import { GalleryClockRulesService } from "src/events/gallery-clock-rules.service";
import { gallerySchedule } from "src/plans/gallery-schedule";
import { cleanUp, createEvent, describeDbSuite, newClient, quietLogger } from "./helpers";

const SUB_PREFIX = "dbtest|clock-rules|";
const HOUR_MS = 60 * 60 * 1000;
const VANCOUVER = "America/Vancouver";

const describeDb = describeDbSuite("gallery clock rules");

describeDb("gallery clock rules against Postgres", () => {
  const client = newClient();
  const service = new GalleryClockRulesService(client as never, quietLogger() as never);
  const eventIds: string[] = [];
  const now = new Date("2026-11-20T12:00:00.000Z");
  const right = gallerySchedule("2026-12-01", VANCOUVER, 7, now);
  const hourOff = {
    galleryOpensAt: new Date(right.galleryOpensAt.getTime() + HOUR_MS),
    galleryClosesAt: new Date((right.galleryClosesAt as Date).getTime() + HOUR_MS),
  };

  beforeAll(() => client.$connect());
  afterEach(() => cleanUp(client, eventIds.splice(0), SUB_PREFIX));
  afterAll(() => client.$disconnect());

  const create = async (overrides: Parameters<typeof createEvent>[1] = {}): Promise<string> => {
    const id = await createEvent(client, {
      date: new Date("2026-12-01T00:00:00.000Z"),
      timezone: VANCOUVER,
      galleryWindowDays: 7,
      ...hourOff,
      ...overrides,
    });
    eventIds.push(id);
    return id;
  };

  const scheduleOf = (id: string) =>
    client.event.findUniqueOrThrow({ where: { id }, select: { galleryOpensAt: true, galleryClosesAt: true } });

  it("moves an upcoming event to its midnights, once", async () => {
    const id = await create();

    await service.applyCurrentRules(now);
    expect(await scheduleOf(id)).toEqual(right);

    await expect(service.applyCurrentRules(now)).resolves.toMatchObject({ moved: 0 });
  });

  it("moves the closing of an open event, and not its opening", async () => {
    const id = await create();

    await service.applyCurrentRules(new Date("2026-12-03T12:00:00.000Z"));

    expect(await scheduleOf(id)).toEqual({ ...hourOff, galleryClosesAt: right.galleryClosesAt });
  });

  it("leaves closed, deactivated and UTC events as they are", async () => {
    const ids = await Promise.all([
      create({ galleryClosedAt: now }),
      create({ deactivatedAt: now }),
      create({ timezone: "UTC" }),
    ]);

    await service.applyCurrentRules(now);

    for (const id of ids) expect(await scheduleOf(id)).toEqual(hourOff);
  });

  it("does not overwrite an event its organizer moves at the same moment", async () => {
    const id = await create();
    const moved = { date: new Date("2026-12-08T00:00:00.000Z"), ...gallerySchedule("2026-12-08", VANCOUVER, 7, now) };
    // The organizer's change lands between the job's read and its write.
    const prisma = client.$extends({
      query: {
        event: {
          findMany: async ({ args, query }) => {
            const events = await query(args);
            await client.event.update({ where: { id }, data: moved });
            return events;
          },
        },
      },
    });
    const racing = new GalleryClockRulesService(prisma as never, quietLogger() as never);

    await racing.applyCurrentRules(now);

    expect(await scheduleOf(id)).toEqual({
      galleryOpensAt: moved.galleryOpensAt,
      galleryClosesAt: moved.galleryClosesAt,
    });
  });
});
