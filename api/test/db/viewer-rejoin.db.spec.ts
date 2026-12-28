/**
 * The role someone comes back with after leaving an event, against a real
 * Postgres (docs/moderation.md §6). Opt-in:
 *
 *   DB_TEST_DATABASE_URL=postgresql://…/everglow_dbtest pnpm run test:db viewer-rejoin
 */
import { AccessLevel, AccountDeletionPhotoPolicy, PrismaClient } from "generated/prisma/client";
import { AbilityFactory } from "src/casl/ability.factory";
import { EventsService } from "src/events/events.service";
import { EventPlanService } from "src/plans/event-plan.service";
import {
  accountDeletionOn,
  addMember,
  cleanUp,
  createEvent,
  createUser,
  describeDbSuite,
  newClient,
  outcomeOf,
  quietLogger,
} from "./helpers";

const SUB_PREFIX = "dbtest|viewerrejoin|";
const { ORGANIZER, PARTICIPANT, VIEWER } = AccessLevel;

const serviceOn = (client: PrismaClient, logger = quietLogger()) =>
  new EventsService(
    client as never,
    new AbilityFactory(client as never),
    { purgeObjects: jest.fn(() => Promise.resolve()) } as never,
    { getDownloadUrl: jest.fn(() => Promise.resolve(null)) } as never,
    new EventPlanService(client as never),
    { countVisibleByUploader: jest.fn(() => Promise.resolve(new Map())) } as never,
    { kick: jest.fn() } as never,
    { kick: jest.fn() } as never,
    logger as never,
  );

describeDbSuite("viewer rejoin")("coming back to an event, against Postgres", () => {
  const prisma = newClient();
  const logger = quietLogger();
  const events = serviceOn(prisma, logger);
  const eventIds: string[] = [];
  let hostId: string;
  let memberId: string;
  let eventId: string;

  const newUser = async () => {
    const id = await createUser(prisma, SUB_PREFIX);
    await prisma.user.update({ where: { id }, data: { termsAcceptedAt: new Date() } });
    return id;
  };

  type LinkRole = typeof PARTICIPANT | typeof VIEWER;
  const linkFor = (role: LinkRole) => `dbtest-${role}-${eventId}`;
  const join = (role: LinkRole) => events.joinByInvitationUrl(memberId, linkFor(role));
  const leave = () => events.leaveEvent(eventId, memberId);
  const changeRole = (role: AccessLevel) => events.updateUserAccessLevel(eventId, hostId, memberId, role);
  const roleOf = async (userId = memberId) =>
    (await prisma.eventAccess.findUnique({ where: { userId_eventId: { userId, eventId } } }))?.accessLevel;
  const restrictions = () => prisma.eventViewerRestriction.count({ where: { eventId } });

  const reset = () => cleanUp(prisma, eventIds.splice(0), SUB_PREFIX);

  beforeAll(async () => {
    await prisma.$connect();
    await reset();
  });

  beforeEach(async () => {
    [hostId, memberId] = [await newUser(), await newUser()];
    eventId = await createEvent(prisma, { creatorId: hostId });
    eventIds.push(eventId);
    await addMember(prisma, eventId, hostId, ORGANIZER);
    await prisma.eventInvite.createMany({
      data: ([PARTICIPANT, VIEWER] as const).map((accessLevel) => ({
        eventId,
        accessLevel,
        token: linkFor(accessLevel),
      })),
    });
    logger.info.mockClear();
  });

  afterEach(reset);
  afterAll(() => prisma.$disconnect());

  it.each([PARTICIPANT, VIEWER] as const)(
    "brings someone an organizer made a viewer back as a viewer by the %s link, every time",
    async (link) => {
      await join(PARTICIPANT);
      await changeRole(VIEWER);

      for (let times = 0; times < 2; times++) {
        await leave();
        await expect(events.previewInvite(memberId, linkFor(link))).resolves.toMatchObject({
          state: "JOINABLE",
          accessLevel: VIEWER,
        });
        await join(link);
        expect(await roleOf()).toBe(VIEWER);
        expect(logger.info).toHaveBeenLastCalledWith(
          { event: "event.joined", eventId, callerId: memberId, accessLevel: VIEWER },
          expect.any(String),
        );
      }
    },
  );

  it("does the same for an organizer who was made a viewer", async () => {
    await addMember(prisma, eventId, memberId, ORGANIZER);
    await changeRole(VIEWER);
    await leave();
    await join(PARTICIPANT);

    expect(await roleOf()).toBe(VIEWER);
  });

  it("makes someone who only used the viewer link a participant by the participant link", async () => {
    await join(VIEWER);
    await leave();
    await join(PARTICIPANT);

    expect(await roleOf()).toBe(PARTICIPANT);
  });

  it.each([PARTICIPANT, ORGANIZER])(
    "forgets it once an organizer makes them a %s, also after a rejoin",
    async (role) => {
      await join(PARTICIPANT);
      await changeRole(VIEWER);
      await leave();
      await join(PARTICIPANT);
      await changeRole(role);
      await leave();
      await join(PARTICIPANT);

      expect(await roleOf()).toBe(PARTICIPANT);
      expect(await restrictions()).toBe(0);
    },
  );

  it("keeps it through a removal: they come back as a viewer once the ban is lifted", async () => {
    await join(PARTICIPANT);
    await changeRole(VIEWER);
    await events.removeUserFromEvent(eventId, hostId, memberId);
    expect(await outcomeOf(join(PARTICIPANT))).toBe("REMOVED_FROM_EVENT");

    await events.liftBan(eventId, hostId, memberId);
    await join(PARTICIPANT);

    expect(await roleOf()).toBe(VIEWER);
  });

  it("forgets it when the event is handed over to them by its last organizer's account deletion", async () => {
    await join(PARTICIPANT);
    await changeRole(VIEWER);

    await accountDeletionOn(prisma).users.remove(hostId, AccountDeletionPhotoPolicy.KEEP);

    expect(await roleOf()).toBe(ORGANIZER);
    expect(await restrictions()).toBe(0);
  });

  it.each<[string, () => Promise<unknown>]>([
    ["the event", () => prisma.event.delete({ where: { id: eventId } })],
    ["the account", () => accountDeletionOn(prisma).users.remove(memberId, AccountDeletionPhotoPolicy.KEEP)],
  ])("goes with %s, after they left", async (_, remove) => {
    await join(PARTICIPANT);
    await changeRole(VIEWER);
    await leave();
    expect(await restrictions()).toBe(1);

    await remove();

    expect(await restrictions()).toBe(0);
  });
});
