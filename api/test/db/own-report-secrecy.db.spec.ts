import "./access-matrix/matrix-env";
import { INestApplication } from "@nestjs/common";
import { randomUUID } from "crypto";
import { Agent, type Server } from "node:http";
import { AccessLevel, PrismaClient, ReportQueue, ReportReason, ReportTargetType } from "generated/prisma/client";
import { coverVersionOf } from "src/moderation/platform/event-covers";
import { ReportsService } from "src/moderation/reports.service";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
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

/** The event the report is about: what the moderator is in it. */
const PLACES = ["visited", "organized"] as const;
type Place = (typeof PLACES)[number];

/** The one thing the worlds differ in. */
interface Filed {
  by: "ana" | "ben";
  reason: ReportReason;
  about: ReportTargetType;
}

interface World {
  ids: Record<Person, string>;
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
  "PATCH /admin/reports/:reportId": ({ reports }) =>
    each(
      reports,
      (id) => `/admin/reports/${id}`,
      dismissal(),
      { action: "REMOVE_PHOTO" },
      { action: "REMOVE_MEMBER" },
      { action: "REMOVE_MEMBER", photos: "DELETE" },
      { ...dismissal(), photos: "DELETE" },
      { action: "UPHOLD" },
      { action: "UPHOLD", photos: "DELETE" },
    ),
  "PUT /admin/reports/:reportId/hold": ({ reports }) =>
    each(reports, (id) => `/admin/reports/${id}/hold`, { until: inDays(30), reason: "LEGAL", shown: NOT_HELD }),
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
};

// A moderator who was reported must not find out who did it, nor for what
// (docs/moderation.md §8). So everything they can ask is asked in worlds that
// are the same except for that, and every answer has to be the same too: a
// refusal here and a success there says as much as a name would.
describeDbSuite("own report secrecy")("a moderator's own report, over the whole of /admin (Postgres)", () => {
  let app: INestApplication<App>;
  let client: PrismaClient;
  const eventIds: string[] = [];
  /** One connection for the thousands of requests: each its own would run the machine out of ports. */
  const connection = new Agent({ keepAlive: true, maxSockets: 1 });
  /** Every row is as old in one world as in the other. */
  const filedAt = new Date(Date.now() - HOUR_MS);
  const before = (hours: number) => new Date(filedAt.getTime() - hours * HOUR_MS);

  const ask = async (world: World, caller: Person, method: string, [path, body]: Request, phone = false) => {
    const token = tokenFor(
      `${SUB_PREFIX}${world.ids[caller]}`,
      phone ? process.env.AUTH0_NATIVE_CLIENT_ID : process.env.AUTH0_ADMIN_CLIENT_ID,
    );
    const response = await request(app.getHttpServer())
      [method.toLowerCase() as "get"](`/${API_GLOBAL_PREFIX}${path}`)
      .agent(connection)
      .set("Authorization", `Bearer ${token}`)
      .send(body);
    return { status: response.status, body: response.body as { data?: unknown; code?: string; message?: string } };
  };

  /** The reports first: one of a deleted event would stay, and be listed in the next world. */
  const cleanWorld = async () => {
    await client.report.deleteMany({ where: { eventTitle: { in: PLACES.map(titleOf) } } });
    await cleanUp(client, eventIds.splice(0), SUB_PREFIX);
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
          platformRole: person === "moderator" || person === "anotherModerator" ? "MODERATOR" : null,
          suspendedAt: person === "suspended" ? before(1) : null,
          details: { create: { username: `sec${ids[person].replaceAll("-", "").slice(0, 20)}`, name: person } },
        },
      });
    }
    return ids;
  };

  /** The report about the moderator is filed through the app's own route, so it lands wherever such a one does. */
  const createWorld = async (place: Place, filed: Filed): Promise<World> => {
    await cleanWorld();
    const since = new Date().toISOString();
    const ids = await createPeople();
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
        moderator: name === "organized" ? AccessLevel.ORGANIZER : AccessLevel.PARTICIPANT,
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
    const world = { ids, events, reports, since, suspendedAt: before(1).toISOString() };
    const answer = await ask(world, filed.by, "POST", [path, { reason: filed.reason }], true);
    expect(answer.status).toBe(201);
    const { id } = answer.body.data as { id: string };
    const { escalatedAt } = await client.report.findUniqueOrThrow({ where: { id } });
    await client.report.update({
      where: { id },
      data: { createdAt: filedAt, escalatedAt: escalatedAt && filedAt },
    });
    reports.own = id;
    return world;
  };

  /** The answer with each id as the name it has in every world, and what happened just now without its time. */
  const readable = (world: World, value: unknown): string => {
    const names = new Map(
      [world.ids, world.events, world.reports].flatMap((ids) => Object.entries(ids).map(([name, id]) => [id, name])),
    );
    return JSON.stringify(value)
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => names.get(id) ?? "<id>")
      .replace(/sec[0-9a-f]{20}/g, "<username>")
      .replace(/20\d\d-\d\d-\d\dT[\d:.]+Z/g, (time) => (new Date(time) > startedAt ? "<now>" : time));
  };
  let startedAt: Date;

  type Answers = Record<string, string>;
  const answersTo = async (world: World, methods: (method: string) => boolean, renew?: () => Promise<World>) => {
    const answers: Answers = {};
    for (const [route, requests] of Object.entries(REQUESTS)) {
      const [method] = route.split(" ");
      if (!methods(method)) continue;
      const count = requests(world).length;
      for (let index = 0; index < count; index += 1) {
        const [path, body] = requests(world)[index];
        const { status, body: answer } = await ask(world, "moderator", method, [path, body]);
        const { data, code, message } = answer;
        const asked = readable(world, [method, path, body ?? null]).replace(/20\d\d-[^"]*?Z/, "<now>");
        answers[asked] = readable(world, { status, data: data ?? null, code, message });
        // What went through may have changed what the next one is told.
        if (renew && status < 400) world = await renew();
      }
    }
    return answers;
  };
  const isRead = (method: string) => method === "GET";

  /** Everything the moderator is ever told, from the moment they are reported until it is decided, and after. */
  const everythingToldIn = async (place: Place, filed: Filed): Promise<Record<string, Answers>> => {
    const renew = () => createWorld(place, filed);
    const reports = app.get(ReportsService);
    const world = await renew();
    const told: Record<string, Answers> = { "just reported": await answersTo(world, isRead) };
    await reports.reportStaleReports(new Date(filedAt.getTime() + 25 * HOUR_MS));
    told["a day later"] = await answersTo(world, isRead);
    const own = `/admin/reports/${world.reports.own}`;
    await ask(world, "anotherModerator", "GET", [own]);
    const hold = { until: inDays(30), reason: "CHILD_SAFETY", shown: NOT_HELD };
    expect((await ask(world, "anotherModerator", "PUT", [`${own}/hold`, hold])).status).toBe(200);
    expect((await ask(world, "anotherModerator", "PATCH", [own, dismissal()])).status).toBe(200);
    told.decided = await answersTo(world, isRead);
    told.tried = await answersTo(await renew(), (method) => !isRead(method), renew);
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
    expect(await client.user.count({ where: { platformRole: { not: null } } })).toBe(0);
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

    it.each<[string, Partial<Filed>]>([["who filed it", { by: "ben" }]])("doesn't tell %s", async (_what, other) => {
      expect(differences(told, await everythingToldIn(place, { ...usual, ...other }))).toEqual([]);
    });
  });
});
