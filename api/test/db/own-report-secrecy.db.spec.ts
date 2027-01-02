import "./access-matrix/matrix-env";
import { INestApplication } from "@nestjs/common";
import { randomUUID } from "crypto";
import { Agent, type Server } from "node:http";
import {
  AccessLevel,
  Prisma,
  PrismaClient,
  ReportHoldReason,
  ReportQueue,
  ReportReason,
  ReportTargetType,
} from "generated/prisma/client";
import { coverVersionOf } from "src/moderation/platform/event-covers";
import { ReportsService } from "src/moderation/reports.service";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import openApi from "../../openapi/openapi.json";
import request from "supertest";
import { App } from "supertest/types";
import { collectRoutes } from "../integration/helpers/route-inventory";
import { bootMatrixApp, signingKeys, tokenFor } from "./access-matrix/matrix-app";
import { addMember, cleanUp, createEvent, createPhoto, describeDbSuite, newClient } from "./helpers";

jest.mock("jwks-rsa", () => ({
  JwksClient: jest.fn().mockImplementation(() => ({ getSigningKeys: () => Promise.resolve(signingKeys) })),
}));

const SUB_PREFIX = "dbtest|secrecy|";
const HOUR_MS = 60 * 60 * 1000;

const PEOPLE = [
  /** Who is reported, and asks everything here. */
  "moderator",
  "anotherModerator",
  /** Two members the same is true of, except that one of them may have reported the moderator. */
  "ana",
  "ben",
  "host",
  /** Nobody the moderator's report could come from. */
  "stranger",
  "suspended",
] as const;
type Person = (typeof PEOPLE)[number];

/** The event the report is about, by what the moderator is in it. They organized the last one when it was filed. */
const PLACES = ["visited", "organized", "stopped organizing"] as const;
type Place = (typeof PLACES)[number];

/** The one thing the worlds differ in. */
interface Filed {
  by: "ana" | "ben";
  reason: ReportReason;
  about: ReportTargetType;
}

interface World {
  ids: Record<Person, string>;
  /** The moderators' staff ids, which aren't the ids of their accounts in the app. */
  staff: Record<"moderator" | "anotherModerator", string>;
  events: Record<Place, string>;
  /** Everything else that could be asked about, by name. */
  reports: Record<string, string>;
  since: string;
  /** Since when the suspended person is, as their page shows it. */
  suspendedAt: string;
}

type Request = [path: string, body?: object];

const titleOf = (place: Place) => `A party they ${place}`;
const coverOf = (place: Place) => `event-covers/${place}`;
/** Each event with what its page shows, so that a request gets as far as the rule. */
const eachEvent = (events: World["events"], request: (id: string, place: Place) => Request): Request[] => [
  ...PLACES.map((place) => request(events[place], place)),
  request(NOBODY, "visited"),
];
const inDays = (days: number) => new Date(Date.now() + days * 24 * HOUR_MS).toISOString();
const each = (ids: Record<string, string>, path: (id: string) => string, ...bodies: object[]): Request[] =>
  [...Object.values(ids), NOBODY].flatMap((id) =>
    bodies.length > 0 ? bodies.map((body): Request => [path(id), body]) : [[path(id)] as Request],
  );
const NOBODY = "00000000-0000-4000-8000-000000000000";
const NOTHING_LOST = { photos: 0, event: false };
const NOT_HELD = { status: "OPEN", holdUntil: null, holdReason: null, authorityReportedAt: null };
/** A dismissal from a page that is up to date: no report is newer than now. */
const dismissal = () => ({ action: "DISMISS", shown: { loss: NOTHING_LOST, newestTargetReportAt: inDays(0) } });

/** Every action a verdict takes, with every value of `photos` and none, as the spec has them: a new one is asked too. */
const VERDICTS = (() => {
  const { schemas } = openApi.components;
  type Property = { enum?: string[]; $ref?: string; allOf?: { $ref: string }[] };
  const valuesOf = ({ enum: values, $ref, allOf }: Property): string[] => {
    if (values) return values;
    const name = ($ref ?? allOf![0].$ref).split("/").at(-1)!;
    return (schemas as Record<string, { enum?: string[] }>)[name].enum!;
  };
  const { action, photos } = schemas.ResolvePlatformReportDto.properties as Record<string, Property>;
  return valuesOf(action).flatMap((value) =>
    [undefined, ...valuesOf(photos)].map((kept) => ({
      ...(value === "DISMISS" ? dismissal() : { action: value }),
      photos: kept,
    })),
  );
})();

/**
 * What the moderator can ask, of every id there is. A new /admin route fails
 * the first test until it is here, and then the others hold it to the same
 * answer in every world.
 */
const REQUESTS: Record<string, (world: World) => Request[]> = {
  "GET /admin/me": () => [["/admin/me"]],
  // Nobody can delete an entry, so the worlds before this one are still in it.
  "GET /admin/audit-log": ({ since }) => [[`/admin/audit-log?limit=100&createdAfter=${since}`]],
  "GET /admin/metrics/overview": () => [["/admin/metrics/overview"]],
  "GET /admin/metrics/growth": () => [["/admin/metrics/growth"]],
  "GET /admin/metrics/events": () => [["/admin/metrics/events"]],
  "GET /admin/metrics/plans": () => [["/admin/metrics/plans"]],
  "GET /admin/metrics/safety": () => [["/admin/metrics/safety"]],
  "GET /admin/metrics/app-health": () => [["/admin/metrics/app-health"]],
  "GET /admin/users": ({ ids }) => [["/admin/users?limit=100"], ...each(ids, (id) => `/admin/users?q=${id}`)],
  "GET /admin/users/:userId": ({ ids }) => each(ids, (id) => `/admin/users/${id}`),
  "GET /admin/users/:userId/events": ({ ids }) => each(ids, (id) => `/admin/users/${id}/events`),
  "GET /admin/events": ({ events }) => [["/admin/events?limit=100"], ...each(events, (id) => `/admin/events?q=${id}`)],
  "GET /admin/events/:eventId": ({ events }) => each(events, (id) => `/admin/events/${id}`),
  "GET /admin/events/:eventId/members": ({ events }) => each(events, (id) => `/admin/events/${id}/members`),
  "GET /admin/reports": ({ ids, events, reports }) => [
    ...[
      "",
      "queue=PLATFORM",
      "queue=ORGANIZERS",
      "queue=PLATFORM&queue=ORGANIZERS",
      "status=ACTIONED&status=DISMISSED&status=TARGET_GONE&queue=ORGANIZERS",
      "sort=TIME_LEFT",
      "sort=RECENTLY_CLOSED&status=DISMISSED",
      ...Object.values(ReportReason).map((reason) => `reason=${reason}&queue=PLATFORM&queue=ORGANIZERS`),
      "search=party",
    ].map((query): Request => [`/admin/reports?limit=100&${query}`]),
    ...each(ids, (id) => `/admin/reports?limit=100&queue=PLATFORM&queue=ORGANIZERS&reporterId=${id}`),
    ...each(ids, (id) => `/admin/reports?limit=100&queue=PLATFORM&queue=ORGANIZERS&subjectUserId=${id}`),
    ...each(events, (id) => `/admin/reports?limit=100&eventId=${id}`),
    ...each(events, (id) => `/admin/reports?limit=100&queue=ORGANIZERS&eventId=${id}`),
    ...each(reports, (id) => `/admin/reports?limit=100&queue=PLATFORM&queue=ORGANIZERS&search=${id}`),
  ],
  "GET /admin/reports/:reportId": ({ reports }) => each(reports, (id) => `/admin/reports/${id}`),
  "GET /admin/reports/:reportId/evidence": ({ reports }) => each(reports, (id) => `/admin/reports/${id}/evidence`),
  "PATCH /admin/reports/:reportId": ({ reports }) => each(reports, (id) => `/admin/reports/${id}`, ...VERDICTS),
  "PUT /admin/reports/:reportId/hold": ({ reports }) =>
    each(
      reports,
      (id) => `/admin/reports/${id}/hold`,
      ...Object.values(ReportHoldReason).map((reason) => ({ until: inDays(30), reason, shown: NOT_HELD })),
    ),
  "DELETE /admin/reports/:reportId/hold": ({ reports }) =>
    each(reports, (id) => `/admin/reports/${id}/hold?status=OPEN`),
  "PUT /admin/reports/:reportId/authority-report": ({ reports }) =>
    each(reports, (id) => `/admin/reports/${id}/authority-report`, {
      reference: "CT-1",
      shown: { authorityReference: null, authorityReportedAt: null },
    }),
  "POST /admin/events/:eventId/lift-review": ({ events }) =>
    each(events, (id) => `/admin/events/${id}/lift-review`, { shown: { underReviewAt: null, loss: NOTHING_LOST } }),
  "POST /admin/events/:eventId/suspend": ({ events }) =>
    each(events, (id) => `/admin/events/${id}/suspend`, { shown: { loss: NOTHING_LOST } }),
  "POST /admin/events/:eventId/restore": ({ events }) =>
    each(events, (id) => `/admin/events/${id}/restore`, {
      shown: { suspendedAt: null, underReviewAt: null, newestEventReportAt: null, loss: NOTHING_LOST },
    }),
  "PATCH /admin/events/:eventId": ({ events }) =>
    eachEvent(events, (id, place) => [`/admin/events/${id}`, { title: "Edited", shown: { title: titleOf(place) } }]),
  "DELETE /admin/events/:eventId/cover": ({ events }) =>
    eachEvent(events, (id, place) => [`/admin/events/${id}/cover?coverVersion=${coverVersionOf(coverOf(place))}`]),
  "DELETE /admin/events/:eventId": ({ events }) => each(events, (id) => `/admin/events/${id}`),
  "POST /admin/users/:userId/suspend": ({ ids }) => each(ids, (id) => `/admin/users/${id}/suspend`),
  "POST /admin/users/:userId/unsuspend": ({ ids, suspendedAt }) =>
    [...Object.values(ids), NOBODY].map((id) => [
      `/admin/users/${id}/unsuspend`,
      { shown: { suspendedAt: id === ids.suspended ? suspendedAt : null } },
    ]),
  "DELETE /admin/users/:userId": ({ ids }) => each(ids, (id) => `/admin/users/${id}?photos=KEEP`),
};

// A moderator who was reported must not find out who did it, nor for what
// (docs/moderation.md §8). So everything they can ask is asked in worlds that
// are the same except for that, and every answer has to be the same too: a
// refusal here and a success there says as much as a name would.
describeDbSuite("own report secrecy")("a moderator's own report, over the whole of /admin (Postgres)", () => {
  let app: INestApplication<App>;
  let client: PrismaClient;
  const eventIds: string[] = [];
  /** A few connections for the thousands of requests: each its own would run the machine out of ports. */
  const connection = new Agent({ keepAlive: true, maxSockets: 8 });
  /** Signing one takes longer than many a request. */
  const tokens = new Map<string, string>();
  /** Every row is as old in one world as in the other. */
  const filedAt = new Date(Date.now() - HOUR_MS);
  const before = (hours: number) => new Date(filedAt.getTime() - hours * HOUR_MS);

  const ask = async (world: World, caller: Person, method: string, [path, body]: Request, phone = false) => {
    const clientId = phone ? process.env.AUTH0_NATIVE_CLIENT_ID : process.env.AUTH0_ADMIN_CLIENT_ID;
    const key = `${clientId} ${world.ids[caller]}`;
    const token = tokens.get(key) ?? tokenFor(`${SUB_PREFIX}${world.ids[caller]}`, clientId);
    tokens.set(key, token);
    const response = await request(app.getHttpServer())
      [method.toLowerCase() as "get"](`/${API_GLOBAL_PREFIX}${path}`)
      .agent(connection)
      .set("Authorization", `Bearer ${token}`)
      .send(body);
    return { status: response.status, body: response.body as { data?: unknown; code?: string; message?: string } };
  };

  /**
   * The reports first: one of a deleted event would stay, and be listed in the
   * next world. The events by their covers too, for those a stopped run left.
   */
  const cleanWorld = async (db: Prisma.TransactionClient = client) => {
    await db.report.deleteMany({ where: { eventTitle: { in: PLACES.map(titleOf) } } });
    await db.event.deleteMany({ where: { coverS3Key: { in: PLACES.map(coverOf) } } });
    await cleanUp(db, eventIds.splice(0), SUB_PREFIX);
  };

  const createPeople = async (): Promise<World["ids"]> => {
    const ids = Object.fromEntries(PEOPLE.map((person) => [person, randomUUID()])) as World["ids"];
    for (const [index, person] of PEOPLE.entries()) {
      await client.user.create({
        data: {
          id: ids[person],
          providerSub: `${SUB_PREFIX}${ids[person]}`,
          createdAt: before(200 - index),
          termsAcceptedAt: before(200),
          suspendedAt: person === "suspended" ? before(1) : null,
          details: { create: { username: `sec${ids[person].replaceAll("-", "").slice(0, 20)}`, name: person } },
        },
      });
    }
    return ids;
  };

  const createStaff = async (ids: World["ids"]): Promise<World["staff"]> => {
    const staff = { moderator: randomUUID(), anotherModerator: randomUUID() };
    await client.staff.createMany({
      data: (["moderator", "anotherModerator"] as const).map((person) => ({
        id: staff[person],
        providerSub: `${SUB_PREFIX}${ids[person]}`,
        name: person,
        role: "MODERATOR",
      })),
    });
    return staff;
  };

  /** The report about the moderator is filed through the app's own route, so it lands wherever such a one does. */
  const createWorld = async (place: Place, filed: Filed): Promise<World> => {
    await cleanWorld();
    const since = new Date().toISOString();
    const ids = await createPeople();
    const staff = await createStaff(ids);
    const events = {} as World["events"];
    const reports: World["reports"] = {};
    for (const [index, name] of PLACES.entries()) {
      const eventId = await createEvent(client, {
        title: titleOf(name),
        createdAt: before(100 - index),
        galleryOpensAt: before(50),
        galleryClosesAt: new Date(filedAt.getTime() + 500 * HOUR_MS),
        coverS3Key: coverOf(name),
      });
      eventIds.push(eventId);
      events[name] = eventId;
      const roles = {
        host: AccessLevel.ORGANIZER,
        moderator: name !== "visited" ? AccessLevel.ORGANIZER : AccessLevel.PARTICIPANT,
        ana: AccessLevel.PARTICIPANT,
        ben: AccessLevel.PARTICIPANT,
      };
      for (const [order, [person, role]] of Object.entries(roles).entries()) {
        const { id } = await addMember(client, eventId, ids[person as Person], role);
        await client.eventAccess.update({ where: { id }, data: { createdAt: before(90 - 10 * index - order) } });
      }
    }

    const eventId = events[place];
    // Something to decide about each of the two, so that either could be removed.
    for (const [index, person] of (["ana", "ben"] as const).entries()) {
      const { id } = await client.report.create({
        data: {
          eventId,
          eventTitle: titleOf(place),
          reporterId: ids.host,
          targetType: ReportTargetType.MEMBER,
          reportedUserId: ids[person],
          reason: ReportReason.HARASSMENT,
          createdAt: before(3 - index),
          ...(person === "ben" && { queue: ReportQueue.PLATFORM, escalatedAt: before(1) }),
        },
      });
      reports[`about ${person}`] = id;
    }
    // One that UPHOLD takes: child safety, about an account that is suspended already.
    const { id: upholdable } = await client.report.create({
      data: {
        eventId,
        eventTitle: titleOf(place),
        reporterId: ids.host,
        targetType: ReportTargetType.MEMBER,
        reportedUserId: ids.suspended,
        reason: ReportReason.CHILD_SAFETY,
        createdAt: before(4),
        queue: ReportQueue.PLATFORM,
        escalatedAt: before(4),
      },
    });
    reports["about suspended"] = upholdable;
    const photoId = await createPhoto(client, eventId, ids.moderator, { createdAt: before(20) });
    const path = {
      MEMBER: `/events/${eventId}/participants/${ids.moderator}/reports`,
      PHOTO: `/photos/${photoId}/reports`,
      EVENT: `/events/${eventId}/reports`,
    }[filed.about];
    const world = { ids, staff, events, reports, since, suspendedAt: before(1).toISOString() };
    const answer = await ask(world, filed.by, "POST", [path, { reason: filed.reason }], true);
    expect(answer.status).toBe(201);
    const { id } = answer.body.data as { id: string };
    const { escalatedAt } = await client.report.findUniqueOrThrow({ where: { id } });
    await client.report.update({
      where: { id },
      data: { createdAt: filedAt, escalatedAt: escalatedAt && filedAt },
    });
    reports.own = id;
    await client.eventAccess.updateMany({
      where: { eventId: events["stopped organizing"], userId: ids.moderator },
      data: { accessLevel: AccessLevel.PARTICIPANT },
    });
    // One on the event itself, from after they stopped organizing it: a verdict on it is a decision on the event.
    const { id: later } = await client.report.create({
      data: {
        eventId,
        eventTitle: titleOf(place),
        reporterId: ids.stranger,
        targetType: ReportTargetType.EVENT,
        reason: ReportReason.OTHER,
        queue: ReportQueue.PLATFORM,
        escalatedAt: filedAt,
        createdAt: new Date(filedAt.getTime() + 1),
      },
    });
    reports["about the event"] = later;
    return world;
  };

  /**
   * Keeps every row of the world, and gives what puts it back as it was, ids
   * included. That takes a fraction of building one, and there is one to renew
   * for each request that changed something. Only the audit log keeps what was
   * done: it can't be deleted from, and it isn't read after a renewal.
   */
  const keep = async (world: World): Promise<() => Promise<World>> => {
    const [people, events] = [{ in: Object.values(world.ids) }, { in: Object.values(world.events) }];
    const [ofEvents, ofReports] = [{ where: { eventId: events } }, { where: { report: { eventId: events } } }];
    const users = await client.user.findMany({ where: { id: people } });
    const staff = await client.staff.findMany({ where: { id: { in: Object.values(world.staff) } } });
    const details = await client.userDetails.findMany({ where: { userId: people } });
    const parties = await client.event.findMany({ where: { id: events } });
    const accesses = await client.eventAccess.findMany(ofEvents);
    const photos = await client.photo.findMany(ofEvents);
    const reports = await client.report.findMany(ofEvents);
    const evidence = await client.reportEvidence.findMany(ofReports);
    const formerOrganizers = await client.reportFormerOrganizer.findMany(ofReports);

    return async () => {
      await client.$transaction(async (db) => {
        await cleanWorld(db);
        await db.user.createMany({ data: users });
        await db.staff.createMany({ data: staff });
        await db.userDetails.createMany({ data: details });
        await db.event.createMany({ data: parties });
        await db.eventAccess.createMany({ data: accesses });
        await db.photo.createMany({ data: photos });
        await db.report.createMany({ data: reports });
        await db.reportEvidence.createMany({ data: evidence });
        await db.reportFormerOrganizer.createMany({ data: formerOrganizers });
      });
      eventIds.push(...Object.values(world.events));
      return world;
    };
  };

  /** The answer with each id as the name it has in every world, and what happened just now without its time. */
  const readable = (world: World, value: unknown): string => {
    const staff = Object.fromEntries(Object.entries(world.staff).map(([name, id]) => [`${name}, as staff`, id]));
    const names = new Map(
      [world.ids, staff, world.events, world.reports].flatMap((ids) =>
        Object.entries(ids).map(([name, id]) => [id, name]),
      ),
    );
    return JSON.stringify(value)
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => names.get(id) ?? "<id>")
      .replace(/sec[0-9a-f]{20}/g, "<username>")
      .replace(/20\d\d-\d\d-\d\dT[\d:.]+Z/g, (time) => (new Date(time) > startedAt ? "<now>" : time));
  };
  let startedAt: Date;

  type Answers = Record<string, string>;
  const answersTo = async (world: World, isAsked: (route: string) => boolean, renew?: () => Promise<World>) => {
    const answers: Answers = {};
    const answer = async (method: string, [path, body]: Request) => {
      const { status, body: answered } = await ask(world, "moderator", method, [path, body]);
      const { data, code, message } = answered;
      const asked = readable(world, [method, path, body ?? null]).replace(/20\d\d-[^"]*?Z/, "<now>");
      answers[asked] = readable(world, { status, data: data ?? null, code, message });
      return status;
    };
    for (const [route, requests] of Object.entries(REQUESTS)) {
      const [method] = route.split(" ");
      if (!isAsked(route)) continue;
      // Opening a report is written down, and may hold it. Every other read leaves all as it was, whatever the order.
      if (isRead(route) && !route.includes(":reportId")) {
        await Promise.all(requests(world).map((one) => answer(method, one)));
        continue;
      }
      for (const one of requests(world)) {
        // What went through may have changed what the next one is told.
        if ((await answer(method, one)) < 400) await renew?.();
      }
    }
    return answers;
  };
  const isRead = (route: string) => route.startsWith("GET");

  /** Everything the moderator is ever told, from the moment they are reported until it is decided, and after. */
  const everythingToldIn = async (place: Place, filed: Filed): Promise<Record<string, Answers>> => {
    const reports = app.get(ReportsService);
    const world = await createWorld(place, filed);
    const renew = await keep(world);
    const told: Record<string, Answers> = { "just reported": await answersTo(world, isRead) };
    await reports.reportStaleReports(new Date(filedAt.getTime() + 25 * HOUR_MS));
    told["a day later"] = await answersTo(world, isRead);
    const own = `/admin/reports/${world.reports.own}`;
    // Opening one about child safety holds it, so what the page showed isn't the same for every report.
    const opened = (await ask(world, "anotherModerator", "GET", [own])).body.data as Record<string, unknown>;
    const shown = Object.fromEntries(Object.keys(NOT_HELD).map((field) => [field, opened[field]]));
    const hold = { until: inDays(30), reason: "CHILD_SAFETY", shown };
    expect((await ask(world, "anotherModerator", "PUT", [`${own}/hold`, hold])).status).toBe(200);
    expect((await ask(world, "anotherModerator", "PATCH", [own, dismissal()])).status).toBe(200);
    told.decided = await answersTo(world, isRead);
    told.tried = await answersTo(await renew(), (route) => !isRead(route), renew);
    await renew();
    await reports.resolveAsPlatform(world.reports.own, world.staff.anotherModerator, "DISMISS");
    const renewDecided = await keep(world);
    const isAboutEvents = (route: string) => !isRead(route) && route.includes("/admin/events");
    told["tried once decided"] = await answersTo(world, isAboutEvents, renewDecided);
    return told;
  };

  /** Only what differs: the rest is thousands of lines. */
  const differences = (one: Record<string, Answers>, other: Record<string, Answers>) =>
    Object.entries(one).flatMap(([when, answers]) => {
      const asked = [...new Set([...Object.keys(answers), ...Object.keys(other[when])])];
      return asked
        .filter((request) => answers[request] !== other[when][request])
        .map((request) => ({ when, request, told: [answers[request], other[when][request]] }));
    });

  beforeAll(async () => {
    startedAt = new Date();
    client = newClient();
    await cleanWorld();
    // Another suite's leftover would count as a moderator who can act.
    expect(await client.staff.count({ where: { disabledAt: null } })).toBe(0);
    app = await bootMatrixApp();
    // The stale check below takes every report there is. It does what it would to another suite's now, so that those
    // are the same in every world.
    await app.get(ReportsService).reportStaleReports(new Date(filedAt.getTime() + 25 * HOUR_MS));
    await app.listen(0, "127.0.0.1");
    (app.getHttpServer() as Server).keepAliveTimeout = 0;
  });

  afterAll(async () => {
    await cleanWorld();
    connection.destroy();
    await app.close();
    await client.$disconnect();
  });

  it("asks every route there is under /admin", () => {
    const served = collectRoutes(app)
      .map(({ method, path }) => `${method} ${path.slice(API_GLOBAL_PREFIX.length + 1)}`)
      .filter((route) => route.split(" ")[1].startsWith("/admin"));

    expect(Object.keys(REQUESTS).sort()).toEqual(served.sort());
  });

  // Whatever is checked before the own-case rule shows here, on a report in any state, without a world for each.
  it("answers every request on the report itself alike, whatever it says and whatever became of it", async () => {
    const world = await createWorld("organized", { by: "ana", reason: "SPAM", about: ReportTargetType.MEMBER });
    const { ids, reports } = world;
    const photoId = await createPhoto(client, world.events.organized, ids.moderator);
    const closed = { resolvedAt: before(-1), closedByRole: "PLATFORM" } as const;
    const kinds: Record<string, Prisma.ReportUncheckedUpdateInput> = {
      "about them": {},
      "about a photo": { targetType: "PHOTO", photoId },
      "about a photo that is gone": { targetType: "PHOTO" },
      "about the event": { targetType: "EVENT", reportedUserId: null },
    };
    const states: Record<string, Prisma.ReportUncheckedUpdateInput> = {
      open: {},
      "with the platform": { queue: "PLATFORM", escalatedAt: filedAt },
      "with a note": { note: "Look at this" },
      "from ben": { reporterId: ids.ben },
      "from a deleted account": { reporterId: null },
      "past its deadline": { removalDueAt: before(1) },
      held: { holdUntil: inDays(30), holdReason: "CHILD_SAFETY" },
      "sent to the authorities": { authorityReference: "CT-1", authorityReportedAt: before(-1) },
      upheld: { ...closed, status: "ACTIONED", closedReason: "MEMBER_REMOVED" },
      dismissed: { ...closed, status: "DISMISSED", closedReason: "DISMISSED" },
      "closed without a verdict": { ...closed, status: "TARGET_GONE", closedReason: "PHOTO_DELETED" },
    };
    const everyReason = Object.fromEntries(Object.values(ReportReason).map((reason) => [reason, { reason }]));
    const asked = Object.entries(REQUESTS)
      .filter(([route]) => route.includes("/admin/reports/:reportId"))
      .flatMap(([route, requests]) =>
        requests(world)
          .filter(([path]) => path.includes(reports.own))
          .map((one) => [route.split(" ")[0], one] as const),
      );
    const asFiled = await client.report.findUniqueOrThrow({ where: { id: reports.own } });

    const answers = new Map<string, Record<string, string[]>>();
    for (const [kind, asKind] of Object.entries(kinds)) {
      for (const [state, inState] of Object.entries({ ...states, ...everyReason })) {
        await client.report.update({ where: { id: reports.own }, data: { ...asFiled, ...asKind, ...inState } });
        for (const [method, one] of asked) {
          const { status, body } = await ask(world, "moderator", method, one);
          const request = JSON.stringify([method, ...one]);
          const answer = JSON.stringify([status, body.code, body.message]);
          const same = answers.get(request) ?? {};
          answers.set(request, { ...same, [answer]: [...(same[answer] ?? []), `${kind}, ${state}`] });
        }
      }
    }

    expect([...answers].filter(([, different]) => Object.keys(different).length > 1)).toEqual([]);
    // 400 is for `photos` with a verdict that takes none, whatever the report.
    const statuses = [...answers.values()].flatMap(Object.keys).map((answer) => (JSON.parse(answer) as [number])[0]);
    expect(new Set(statuses)).toEqual(new Set([400, 403]));
  });

  // What a decision deletes depends on the reports that are open: each keeps its own photo, or the event nobody is in.
  describe.each([
    ["under review, with members", false, false],
    ["under review, nobody is in any more", true, false],
    // Suspending it closes that report, and no review keeps it: nothing but the moderator's own report could.
    ["nobody is in any more, with one other open report, about the event", true, true],
  ])("in an event whose gallery has closed, %s", (_what, isEmpty, isOnlyOther) => {
    const toldAbout = async (filed: Filed, isAlone = false): Promise<Answers> => {
      const world = await createWorld("stopped organizing", filed);
      const { ids, staff, reports } = world;
      const eventId = world.events["stopped organizing"];
      const photoOf = async (person: Person) => createPhoto(client, eventId, ids[person], { createdAt: before(10) });
      await photoOf("host");
      const other = { eventId, eventTitle: titleOf("stopped organizing"), reason: ReportReason.OTHER };
      const reported = { targetType: ReportTargetType.PHOTO, photoId: await photoOf("ana"), reportedUserId: ids.ana };
      const data = { ...other, ...reported, reporterId: ids.host, createdAt: before(5) };
      reports["about a photo"] = (await client.report.create({ data })).id;
      // Before theirs, so that theirs is the newest when it is about the event too, and at a time of its own: reports
      // filed at the same time come in the order of their ids.
      await client.report.update({ where: { id: reports["about the event"] }, data: { createdAt: before(3.5) } });
      if (isAlone) {
        await client.staff.update({ where: { id: staff.anotherModerator }, data: { disabledAt: new Date() } });
      }
      if (isEmpty) await client.eventAccess.deleteMany({ where: { eventId } });
      if (isOnlyOther) {
        await client.report.updateMany({
          where: { eventId, id: { notIn: [reports.own, reports["about the event"]] } },
          data: { status: "DISMISSED", resolvedAt: before(-0.5) },
        });
      }
      const closedAt = before(-0.5);
      const underReviewAt = isOnlyOther ? null : filedAt;
      const event = { galleryClosesAt: closedAt, galleryClosedAt: closedAt, underReviewAt };
      await client.event.update({ where: { id: eventId }, data: event });

      const review = { underReviewAt, loss: NOTHING_LOST };
      const page: [string, Request][] = [
        ["GET", [`/admin/events/${eventId}`]],
        ["GET", [`/admin/reports?limit=100&queue=PLATFORM&queue=ORGANIZERS&eventId=${eventId}`]],
        ...Object.values(reports).map((id): [string, Request] => ["GET", [`/admin/reports/${id}`]]),
      ];
      const dismiss = (name: string): [string, Request] => ["PATCH", [`/admin/reports/${reports[name]}`, dismissal()]];
      const asked: [string, Request][] = [
        ...page,
        // The newest report there is without theirs: with theirs, it would be a newer one.
        [
          "POST",
          [
            `/admin/events/${eventId}/restore`,
            { shown: { ...review, suspendedAt: null, newestEventReportAt: before(3.5) } },
          ],
        ],
        ["POST", [`/admin/events/${eventId}/lift-review`, { shown: review }]],
        ["POST", [`/admin/events/${eventId}/suspend`, { shown: { loss: NOTHING_LOST } }]],
        // As a report's page sends it, which doesn't show the event.
        ["POST", [`/admin/events/${eventId}/suspend`]],
        dismiss("about the event"),
        dismiss("about a photo"),
        ...page,
      ];
      const answers: Answers = {};
      for (const [index, [method, one]] of asked.entries()) {
        const { status, body } = await ask(world, "moderator", method, one);
        answers[`${index} ${method} ${readable(world, one[0])}`] = readable(world, [status, body]);
      }
      return answers;
    };

    it("tells nothing about the report by what would be deleted", async () => {
      const usual = await toldAbout({ by: "ana", reason: ReportReason.SPAM, about: ReportTargetType.MEMBER });

      for (const about of Object.values(ReportTargetType)) {
        for (const reason of [ReportReason.SPAM, ReportReason.CHILD_SAFETY]) {
          const other = await toldAbout({ by: "ben", reason, about });
          expect(differences({ [about]: usual }, { [about]: other })).toEqual([]);
        }
      }
    });

    it("says just as little when there is no other moderator", async () => {
      const usual: Filed = { by: "ana", reason: ReportReason.SPAM, about: ReportTargetType.MEMBER };
      const eventIn = (answers: Answers) => Object.values(answers)[0];

      const nothing = '"lossIfRestored":null,"lossIfReviewEnds":null,"lossIfSuspended":null,"newestEventReportAt":null';
      expect(eventIn(await toldAbout(usual))).toContain(nothing);
      expect(eventIn(await toldAbout(usual, true))).toContain(nothing);
    });
  });

  // A report about a moderator stays open whatever else is decided. Were it only the serious ones, the moderator could
  // tell theirs from the rest by its staying open (docs/moderation.md §3).
  describe.each(PLACES)("once another moderator decided something else in an event they %s", (place) => {
    type Others = Record<"member" | "photo" | "event", string>;
    const verdict = (reportId: string, body: object): [string, Request] => [
      "PATCH",
      [`/admin/reports/${reportId}`, body],
    ];
    const decisions: Record<string, (eventId: string, others: Others) => [string, Request][]> = {
      "suspended the event": (eventId) => [["POST", [`/admin/events/${eventId}/suspend`]]],
      "deleted the event": (eventId) => [["DELETE", [`/admin/events/${eventId}`]]],
      "removed their photo for another report": (_, { photo }) => [verdict(photo, { action: "REMOVE_PHOTO" })],
      "dismissed another report about the same": (_, others) =>
        Object.values(others).map((id) => verdict(id, dismissal())),
    };

    const toldAfter = async (decision: string, filed: Filed): Promise<Answers> => {
      const world = await createWorld(place, filed);
      const { ids, reports } = world;
      const eventId = world.events[place];
      const { id: photoId, s3Key } = await client.photo.findFirstOrThrow({
        where: { eventId, addedById: ids.moderator },
      });
      const other = {
        eventId,
        eventTitle: titleOf(place),
        reporterId: ids.host,
        reportedUserId: ids.moderator,
        reason: ReportReason.OTHER,
        queue: ReportQueue.PLATFORM,
        escalatedAt: before(5),
      };
      const evidence = { create: { objectS3Key: s3Key, subjectUserId: ids.moderator } };
      const [member, photo] = [
        await client.report.create({ data: { ...other, targetType: "MEMBER", createdAt: before(6) } }),
        await client.report.create({
          data: { ...other, targetType: "PHOTO", photoId, evidence, createdAt: before(5) },
        }),
      ];
      Object.assign(reports, { "another about them": member.id, "another about their photo": photo.id });

      const others = { member: member.id, photo: photo.id, event: reports["about the event"] };
      for (const [method, one] of decisions[decision](eventId, others)) {
        expect((await ask(world, "anotherModerator", method, one)).status).toBeLessThan(300);
      }
      expect(await client.report.findUniqueOrThrow({ where: { id: reports.own } })).toMatchObject({ status: "OPEN" });
      return answersTo(world, isRead);
    };

    it.each(Object.keys(decisions))("doesn't tell what theirs is for: they %s", async (decision) => {
      const usual: Filed = { by: "ana", reason: ReportReason.SPAM, about: ReportTargetType.MEMBER };
      const told = await toldAfter(decision, usual);

      const { MEMBER, PHOTO, EVENT } = ReportTargetType;
      const { SPAM, CHILD_SAFETY } = ReportReason;
      const others: Partial<Filed>[] = [
        { about: MEMBER, reason: CHILD_SAFETY },
        { about: PHOTO, reason: SPAM },
        { about: PHOTO, reason: CHILD_SAFETY },
        // One about child safety puts the event under review, which they see anyway (docs/moderation.md §8).
        ...(place !== "visited" ? [{ about: EVENT, reason: SPAM }] : []),
      ];
      for (const filed of others) {
        const other = await toldAfter(decision, { ...usual, ...filed });
        expect({ filed, differ: differences({ [decision]: told }, { [decision]: other }) }).toEqual({
          filed,
          differ: [],
        });
      }
    });
  });

  describe.each(PLACES)("in an event they %s", (place) => {
    const usual: Filed = { by: "ana", reason: ReportReason.SPAM, about: ReportTargetType.MEMBER };
    let told: Record<string, Answers>;

    beforeAll(async () => {
      told = await everythingToldIn(place, usual);
    });

    // Two answers are also alike when neither request got as far as the rule, so what was sent has to be right.
    it("answers what they send about the report by the rule, never by what was sent", () => {
      const answers = Object.values(told).flatMap((asked) =>
        Object.entries(asked).map(([request, answer]) => {
          const [method, path] = JSON.parse(request) as [string, string];
          const { status, code } = JSON.parse(answer) as { status: number; code?: string };
          return { request: `${method} ${path.split("?")[0]}`, status, code };
        }),
      );
      // A verdict can be one that this report doesn't take, or come with what that verdict doesn't.
      const refusedAsSent = answers.filter(
        ({ request, status }) => status === 400 && !request.startsWith("PATCH /admin/reports/"),
      );
      expect(refusedAsSent).toEqual([]);

      const own = "/admin/reports/own";
      const kept = [
        `GET ${own}`,
        `GET ${own}/evidence`,
        `PUT ${own}/hold`,
        `DELETE ${own}/hold`,
        `PUT ${own}/authority-report`,
      ];
      for (const request of kept) {
        const given = answers.filter((answer) => answer.request === request);
        expect(given.length).toBeGreaterThan(0);
        for (const answer of given) expect(answer).toEqual({ request, status: 403, code: "CANNOT_HANDLE_OWN_REPORT" });
      }
    });

    it("answers UPHOLD on the report by the rule, and takes it on another", () => {
      const upholding = (report: string, extra = {}) => {
        const request = JSON.stringify(["PATCH", `/admin/reports/${report}`, { action: "UPHOLD", ...extra }]);
        const { status, code } = JSON.parse(told.tried[request]) as { status: number; code?: string };
        return code ?? status;
      };

      expect(upholding("own")).toBe("CANNOT_RESOLVE_OWN_REPORT");
      // Even when it is sent wrong: any other answer would say what kind of report it is.
      expect(upholding("own", { photos: "DELETE" })).toBe("CANNOT_RESOLVE_OWN_REPORT");
      expect(upholding("about suspended")).toBe(200);
    });

    it.each<[string, Partial<Filed>]>([
      ["who filed it", { by: "ben" }],
      ["that it is about child safety", { reason: ReportReason.CHILD_SAFETY }],
      ["that it is about violence", { reason: ReportReason.VIOLENCE }],
      ["that it is about a photo", { about: ReportTargetType.PHOTO }],
      ["that it is about a photo and child safety", { about: ReportTargetType.PHOTO, reason: "CHILD_SAFETY" }],
      ...(place !== "visited"
        ? [["that it is about the event", { about: ReportTargetType.EVENT }] as [string, Partial<Filed>]]
        : []),
    ])("doesn't tell %s", async (_what, other) => {
      expect(differences(told, await everythingToldIn(place, { ...usual, ...other }))).toEqual([]);
    });

    // The one kind they can tell, on purpose: its legal deadline is shown to everyone (docs/moderation.md §8).
    it("tells of an intimate image only by its deadline", async () => {
      const image = { about: ReportTargetType.PHOTO, reason: ReportReason.NON_CONSENSUAL_INTIMATE_IMAGE };
      const withoutDeadline = (answers: Record<string, Answers>) =>
        JSON.parse(
          JSON.stringify(answers)
            .replace(/\\"removalDueAt\\":(null|\\"[^"]*\\")/g, "")
            .replace(/\\"intimateImages\\":\{.*?\}\}/g, ""),
        ) as Record<string, Answers>;
      const other = await everythingToldIn(place, { ...usual, ...image });

      expect(differences(told, other)).not.toEqual([]);
      expect(differences(withoutDeadline(told), withoutDeadline(other))).toEqual([]);
    });
  });
});
