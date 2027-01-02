import { INestApplication } from "@nestjs/common";
import { AccessLevel, Event, Prisma, PrismaClient } from "generated/prisma/client";
import { Server } from "http";
import { DeepMockProxy, mockReset } from "jest-mock-extended";
import { EVENT_COVER_S3_KEY_PREFIX } from "src/events/events.constants";
import { resolveApiErrorMessage } from "src/common/errors/api-error-codes";
import { buildInvitationUrl } from "src/events/events.invitation";
import { eventAccessWithUserInclude, eventWithCallerAccessInclude } from "src/events/events.types";
import { buildImageS3Key, MAX_IMAGE_SIZE_BYTES } from "src/images/images.constants";
import { EventsController } from "src/events/events.controller";
import { S3Service } from "src/sdk/aws/s3/s3.service";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import request from "supertest";
import { expectApiError, expectOnlyApiError } from "./helpers/expect-api-error";
import { BAD_REQUEST_CODE, FORBIDDEN_CODE, NOT_FOUND_CODE, UNAUTHORIZED_CODE } from "src/common/errors/http.errors";
import {
  TEST_DELETING_ACCESS_TOKEN,
  TEST_OTHER_ACCESS_TOKEN,
  TEST_OTHER_USER_ID,
  TEST_SUSPENDED_ACCESS_TOKEN,
  TEST_TARGET_USER_ID,
  authHeader,
} from "./helpers/auth.fixtures";
import { gallerySchedule } from "src/plans/gallery-schedule";
import { buildFreePlan } from "./helpers/plans.fixtures";
import { createTestApp } from "./helpers/create-test-app";
import { collectRoutes } from "./helpers/route-inventory";
import {
  EVENT_ROUTES,
  EventRoute,
  TEST_EVENT_ID,
  TEST_INVITE_TOKEN,
  TEST_OTHER_EVENT_ID,
  TEST_OTHER_INVITE_TOKEN,
  buildEvent,
  buildEventAccessWithUser,
  buildEventInvite,
  buildOrganizerAccess,
  buildOtherUserEvent,
  buildOtherUserWithDetails,
  buildParticipantAccess,
  buildSuspendedEvent,
  buildTargetParticipantAccess,
  buildTargetUserWithDetails,
  buildViewerAccess,
  buildViewerEventInvite,
  createEventPayload,
  eventWithCallerAccess,
  expectedEventResponse,
  updateEventPayload,
} from "./helpers/events.fixtures";
import { TEST_PHOTO_ID, withPhotoDerivatives } from "./helpers/photos.fixtures";
import { TEST_USER_ID, buildUserWithDetails, buildUserWithoutDetails } from "./helpers/users.fixtures";

const EVENTS_BASE_PATH = `/${API_GLOBAL_PREFIX}/events`;
const COVER_UPLOAD_URL = "https://s3.example/cover-put?sig=1";
const COVER_URL = "https://s3.example/cover-get?sig=1";
const COVER_UPLOAD_ID = "9f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f";
const IMAGE_SHA256 = "5e".repeat(32);
const COVER_S3_KEY = buildImageS3Key(EVENT_COVER_S3_KEY_PREFIX, TEST_EVENT_ID, COVER_UPLOAD_ID);

type WrappedResponse<T> = {
  data: T;
  meta: {
    timestamp: string;
    path: string;
  };
};

type ErrorResponse = {
  message?: string;
  meta: {
    timestamp: string;
    path: string;
  };
};

type EventResponseBody = {
  id: string;
  title: string;
  description: string | null;
  date: string;
  creatorId: string;
  accessLevel: AccessLevel;
  invitationUrl: string;
  invites: Array<{ accessLevel: AccessLevel; invitationUrl: string }>;
  coverUrl: string | null;
  status: "ACTIVE" | "UNDER_REVIEW";
  galleryState: "UPCOMING" | "OPEN" | "CLOSED";
  galleryOpensAt: string;
  galleryClosesAt: string | null;
  galleryWindowDays: number | null;
  galleryWindowOptions: number[];
  deactivatedAt: string | null;
  photoCount: number;
  createdAt: string;
  updatedAt: string;
};

type ParticipantResponseBody = {
  userId: string;
  name: string;
  accessLevel: AccessLevel;
  avatarUrl: string | null;
  isBlockedByCaller: boolean;
  photoCount: number;
};

describe("EventsController (integration)", () => {
  let app: INestApplication;
  let prisma: DeepMockProxy<PrismaClient>;
  let httpServer: Server;

  // Event responses read the caller's role with one narrow select for all their events.
  // Other membership lookups stay empty unless a test says who is a member.
  const mockRoles = (roleOf: (eventId: string) => AccessLevel | undefined) => {
    prisma.eventAccess.findMany.mockImplementation(((args: {
      where?: { userId?: string; eventId?: { in?: string[] } };
      select?: { eventId?: boolean; accessLevel?: boolean };
    }) => {
      if (args.select?.accessLevel && args.select.eventId && args.where?.userId && args.where.eventId?.in) {
        return Promise.resolve(
          args.where.eventId.in.filter(roleOf).map((eventId) => ({ eventId, accessLevel: roleOf(eventId) })),
        );
      }
      return Promise.resolve([]);
    }) as never);
  };

  /** The caller has this row's role on every event they read. */
  const mockCallerRole = ({ accessLevel }: { accessLevel: AccessLevel }) => mockRoles(() => accessLevel);

  /** One role per event. An event missing from the map has no membership row for the caller. */
  const mockMemberRoles = (roles: Record<string, AccessLevel>) => mockRoles((eventId) => roles[eventId]);

  const s3Service = {
    deleteObjects: jest.fn(),
    deleteObject: jest.fn(),
    sha256OfObject: jest.fn(),
    headObject: jest.fn(),
    getPresignedUploadUrl: jest.fn(),
    getPresignedDownloadUrl: jest.fn(),
  };

  beforeAll(async () => {
    const context = await createTestApp((builder) => builder.overrideProvider(S3Service).useValue(s3Service));
    app = context.app;
    prisma = context.prisma;
    httpServer = app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    mockReset(prisma);
    // Nobody is a moderator, so no report is kept for a verdict of its own.
    prisma.staff.findMany.mockResolvedValue([]);
    // Every event is on the free plan's first version unless a test says otherwise.
    prisma.plan.findUnique.mockResolvedValue(buildFreePlan());
    prisma.plan.findFirst.mockResolvedValue(buildFreePlan());
    prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
    prisma.userBlock.findMany.mockResolvedValue([]);
    // Usage on event responses: nothing counted unless a test says so.
    prisma.eventAccess.groupBy.mockResolvedValue([] as never);
    prisma.photo.groupBy.mockResolvedValue([] as never);
    prisma.event.findMany.mockResolvedValue([]);
    prisma.report.groupBy.mockResolvedValue([] as never);
    // Interactive transactions run their callback against the same mock client.
    prisma.$transaction.mockImplementation(async (fn) => (fn as (tx: unknown) => Promise<unknown>)(prisma));
    // Plan limits: no active events and a nearly empty event, unless a test says otherwise.
    prisma.event.count.mockResolvedValue(0);
    prisma.eventAccess.count.mockResolvedValue(1);
    // No open event reports: covers are visible.
    prisma.report.findMany.mockResolvedValue([]);
    prisma.eventAccess.findUnique.mockResolvedValue(null);
    mockCallerRole(buildOrganizerAccess());
    prisma.photo.findMany.mockResolvedValue([]);
    prisma.eventInvite.findMany.mockResolvedValue([]);
    Object.values(s3Service).forEach((mock) => mock.mockReset());
    s3Service.deleteObjects.mockResolvedValue({ deleted: [], failed: [] });
    s3Service.deleteObject.mockResolvedValue(undefined);
    s3Service.sha256OfObject.mockResolvedValue(IMAGE_SHA256);
    // Those bytes are of no image the platform removed.
    prisma.reportEvidence.findMany.mockResolvedValue([]);
    s3Service.getPresignedUploadUrl.mockResolvedValue(COVER_UPLOAD_URL);
    s3Service.getPresignedDownloadUrl.mockResolvedValue(COVER_URL);
  });

  // The checks every events route shares, over the EVENT_ROUTES table.
  describe("every events route", () => {
    const NOT_A_UUID = "not-a-uuid";

    const send = (
      route: EventRoute,
      {
        eventId = TEST_EVENT_ID,
        userId = TEST_TARGET_USER_ID,
        headers = authHeader(),
      }: { eventId?: string; userId?: string; headers?: Record<string, string> } = {},
    ) => {
      const pending = request(httpServer)[route.method](route.path(eventId, userId)).set(headers);
      return route.body ? pending.send(route.body) : pending;
    };

    const takesEventId = (route: EventRoute) =>
      route.path(TEST_EVENT_ID, TEST_TARGET_USER_ID) !== route.path(TEST_OTHER_EVENT_ID, TEST_TARGET_USER_ID);
    const takesUserId = (route: EventRoute) =>
      route.path(TEST_EVENT_ID, TEST_TARGET_USER_ID) !== route.path(TEST_EVENT_ID, TEST_OTHER_USER_ID);

    const PRISMA_WRITES = [
      "create",
      "createMany",
      "createManyAndReturn",
      "update",
      "updateMany",
      "updateManyAndReturn",
      "upsert",
      "delete",
      "deleteMany",
    ];
    // Raw statements include the row locks and the photo deletes that return keys.
    const RAW_STATEMENTS = ["$executeRaw", "$executeRawUnsafe", "$queryRaw", "$queryRawUnsafe"];

    /** Every Prisma write and raw statement the request issued, by name. */
    const writesIssued = () => {
      const client = prisma as unknown as Record<string, Record<string, jest.Mock> | jest.Mock>;
      const delegates = Object.values(Prisma.ModelName).map((model) => model.charAt(0).toLowerCase() + model.slice(1));
      const writes = delegates.flatMap((delegate) =>
        PRISMA_WRITES.filter(
          (method) => (client[delegate] as Record<string, jest.Mock>)[method].mock.calls.length > 0,
        ).map((method) => `${delegate}.${method}`),
      );
      const raw = RAW_STATEMENTS.filter((method) => (client[method] as jest.Mock).mock.calls.length > 0);
      return [...writes, ...raw];
    };

    const expectNothingChanged = () => {
      expect(writesIssued()).toEqual([]);
      expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
      expect(s3Service.deleteObject).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    };

    const organizedEvent = () => eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]);

    it("lists every route EventsController serves in EVENT_ROUTES, so a new events route gets these checks", () => {
      const served = collectRoutes(app)
        .filter((route) => route.controller === EventsController)
        .map((route) => route.key.replace(`/${API_GLOBAL_PREFIX}/`, "/"));

      expect(EVENT_ROUTES.map((route) => route.label).sort()).toEqual(served.sort());
    });

    it.each(EVENT_ROUTES)("returns 401 UNAUTHORIZED without an access token on $label", async (route) => {
      const response = await send(route, { headers: {} }).expect(401);

      expectApiError(response.body, UNAUTHORIZED_CODE);
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      expectNothingChanged();
    });

    it.each(EVENT_ROUTES.filter(takesEventId))(
      "returns 400 for a non-UUID eventId on $label, touching nothing",
      async (route) => {
        // An event the caller organizes, so only the id check can refuse the request.
        prisma.event.findUnique.mockResolvedValue(organizedEvent());

        const response = await send(route, { eventId: NOT_A_UUID }).expect(400);

        expectApiError(response.body, BAD_REQUEST_CODE);
        expect(prisma.event.findUnique).not.toHaveBeenCalled();
        expectNothingChanged();
      },
    );

    it.each(EVENT_ROUTES.filter(takesUserId))(
      "returns 400 for a non-UUID targetUserId or ban userId on $label",
      async (route) => {
        prisma.event.findUnique.mockResolvedValue(organizedEvent());

        const response = await send(route, { userId: NOT_A_UUID }).expect(400);

        expectApiError(response.body, BAD_REQUEST_CODE);
        expect(prisma.event.findUnique).not.toHaveBeenCalled();
        expectNothingChanged();
      },
    );

    it.each(EVENT_ROUTES.filter((route) => route.organizerChange))(
      "returns 403 EVENT_SUSPENDED on $label for a suspended event, changing nothing",
      async (route) => {
        prisma.event.findUnique.mockResolvedValue(
          eventWithCallerAccess(buildSuspendedEvent(), [buildOrganizerAccess()]),
        );

        const response = await send(route).expect(403);

        expectApiError(response.body, "EVENT_SUSPENDED");
        expect(s3Service.headObject).not.toHaveBeenCalled();
        expectNothingChanged();
      },
    );

    it.each(EVENT_ROUTES)("returns 403 ACCOUNT_SUSPENDED on $label for a suspended account", async (route) => {
      prisma.event.findUnique.mockResolvedValue(organizedEvent());

      const response = await send(route, { headers: authHeader(TEST_SUSPENDED_ACCESS_TOKEN) }).expect(403);

      expectApiError(response.body, "ACCOUNT_SUSPENDED");
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      expect(prisma.event.findUnique).not.toHaveBeenCalled();
      expectNothingChanged();
    });

    it.each(EVENT_ROUTES)(
      "returns 401 ACCOUNT_DELETION_IN_PROGRESS on $label for an account being deleted",
      async (route) => {
        prisma.event.findUnique.mockResolvedValue(organizedEvent());

        const response = await send(route, { headers: authHeader(TEST_DELETING_ACCESS_TOKEN) }).expect(401);

        expectApiError(response.body, "ACCOUNT_DELETION_IN_PROGRESS");
        expect(prisma.user.findUnique).not.toHaveBeenCalled();
        expect(prisma.event.findUnique).not.toHaveBeenCalled();
        expectNothingChanged();
      },
    );
  });

  describe("POST /events", () => {
    const path = EVENTS_BASE_PATH;

    it("returns 403 ACTIVE_EVENT_LIMIT_REACHED when the caller already has 2 active events", async () => {
      prisma.event.count.mockResolvedValue(2);

      const response = await request(httpServer).post(path).set(authHeader()).send(createEventPayload()).expect(403);

      expectOnlyApiError(response.body, "ACTIVE_EVENT_LIMIT_REACHED", { limit: 2 });
      expect(prisma.event.create).not.toHaveBeenCalled();
    });

    it("returns 201 with the event already created when a request key is sent again", async () => {
      const created = buildEvent();
      const payload = { ...createEventPayload(), requestKey: "0b0a4a3e-5f0c-4c57-9a35-6f1d1a5e9c11" };
      prisma.requestKey.createMany.mockResolvedValueOnce({ count: 1 });
      prisma.event.create.mockResolvedValue(created);
      await request(httpServer).post(path).set(authHeader()).send(payload).expect(201);
      const [claim] = prisma.requestKey.createMany.mock.calls[0][0]!.data as { detailsHash: string }[];

      prisma.requestKey.createMany.mockResolvedValue({ count: 0 });
      prisma.requestKey.findUniqueOrThrow.mockResolvedValue({ ...claim, resourceId: created.id } as never);
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(created, [buildOrganizerAccess()]) as never);
      const again = await request(httpServer).post(path).set(authHeader()).send(payload).expect(201);

      expect((again.body as WrappedResponse<EventResponseBody>).data.id).toBe(created.id);
      expect(prisma.event.create).toHaveBeenCalledTimes(1);

      const changed = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send({ ...payload, title: "Something else" })
        .expect(409);
      expect(changed.body).toMatchObject({ code: "EVENT_REQUEST_KEY_USED" });
    });

    it("returns 400 for a request key that is not a UUID", async () => {
      await request(httpServer)
        .post(path)
        .set(authHeader())
        .send({ ...createEventPayload(), requestKey: "again" })
        .expect(400);
      expect(prisma.event.create).not.toHaveBeenCalled();
    });

    it("returns 201 and a mapped event response on success", async () => {
      const payload = createEventPayload();
      const createdEvent = buildEvent();

      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      prisma.event.create.mockResolvedValue(createdEvent);

      const response = await request(httpServer).post(path).set(authHeader()).send(payload).expect(201);

      const body = response.body as WrappedResponse<EventResponseBody>;
      expect(body.data).toMatchObject(expectedEventResponse(createdEvent));
      expect(body.data.invitationUrl).toBe(buildInvitationUrl(createdEvent.invitationUrl));
      expect(body.meta.path).toBe(path);

      expect(prisma.event.create).toHaveBeenCalledTimes(1);
    });

    describe("gallery length and date", () => {
      const day = 24 * 60 * 60 * 1000;
      const calendarDay = (from: Date) => from.toISOString().slice(0, 10);

      it("keeps the gallery open the length the host picked, from a future date on", async () => {
        const ymd = calendarDay(new Date(Date.now() + 30 * day));
        const schedule = gallerySchedule(ymd, "UTC", 7);
        prisma.event.create.mockResolvedValue(buildEvent());

        await request(httpServer)
          .post(path)
          .set(authHeader())
          .send(createEventPayload({ date: ymd, galleryWindowDays: 7 }))
          .expect(201);

        expect(prisma.event.create.mock.calls[0][0].data).toMatchObject({
          date: new Date(`${ymd}T00:00:00.000Z`),
          timezone: "UTC",
          galleryWindowDays: 7,
          galleryOpensAt: schedule.galleryOpensAt,
          galleryClosesAt: schedule.galleryClosesAt,
        });
      });

      it("returns 400 for a gallery length the plan doesn't offer", async () => {
        const response = await request(httpServer)
          .post(path)
          .set(authHeader())
          .send(createEventPayload({ galleryWindowDays: 10 }))
          .expect(400);

        expectApiError(response.body, BAD_REQUEST_CODE);
        expect(prisma.event.create).not.toHaveBeenCalled();
      });

      it("returns 400 for a gallery length that isn't a whole number of days", async () => {
        await request(httpServer)
          .post(path)
          .set(authHeader())
          .send(createEventPayload({ galleryWindowDays: 2.5 }))
          .expect(400);

        expect(prisma.event.create).not.toHaveBeenCalled();
      });

      it("returns 400 for a date more than 12 months ahead", async () => {
        const response = await request(httpServer)
          .post(path)
          .set(authHeader())
          .send(createEventPayload({ date: calendarDay(new Date(Date.now() + 400 * day)) }))
          .expect(400);

        expectApiError(response.body, BAD_REQUEST_CODE);
        expect(prisma.event.create).not.toHaveBeenCalled();
      });

      it("gives a 14-day gallery when no length is picked and the plan offers two weeks", async () => {
        // The free plan's longest option is 30 days; two weeks wins because it is on offer.
        prisma.event.create.mockResolvedValue(buildEvent());

        await request(httpServer).post(path).set(authHeader()).send(createEventPayload()).expect(201);

        expect(prisma.event.create.mock.calls[0][0].data).toMatchObject({ galleryWindowDays: 14 });
      });

      it("returns 400 for a calendar day that does not exist, such as 2026-02-30", async () => {
        const response = await request(httpServer)
          .post(path)
          .set(authHeader())
          .send(createEventPayload({ date: "2026-02-30" }))
          .expect(400);

        expectApiError(response.body, BAD_REQUEST_CODE);
        expect(prisma.event.create).not.toHaveBeenCalled();
      });
    });

    it("returns 400 for a timezone that is not an IANA zone, creating nothing", async () => {
      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send(createEventPayload({ timezone: "Mars/Olympus_Mons" }))
        .expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.event.create).not.toHaveBeenCalled();
    });

    it("accepts a 100-character title and refuses a 101-character one", async () => {
      prisma.event.create.mockResolvedValue(buildEvent());

      await request(httpServer)
        .post(path)
        .set(authHeader())
        .send(createEventPayload({ title: "a".repeat(100) }))
        .expect(201);
      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send(createEventPayload({ title: "a".repeat(101) }))
        .expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.event.create).toHaveBeenCalledTimes(1);
      expect(prisma.event.create.mock.calls[0][0].data).toMatchObject({ title: "a".repeat(100) });
    });

    it("returns 400 when the payload fails validation", async () => {
      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send({ title: "", date: "not-a-date" })
        .expect(400);

      const body = response.body as ErrorResponse;
      expect(body.message).toBeDefined();
      expect(body.meta.path).toBe(path);
    });

    it("returns 400 when unknown properties are sent", async () => {
      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send({ ...createEventPayload(), unexpectedField: true })
        .expect(400);

      const body = response.body as ErrorResponse;
      expect(body.message).toBeDefined();
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).post(path).send(createEventPayload()).expect(401);
    });

    it("returns 404 when the authenticated creator does not exist", async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).post(path).set(authHeader()).send(createEventPayload()).expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
    });

    it("returns 422 when onboarding is incomplete", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithoutDetails());

      const response = await request(httpServer).post(path).set(authHeader()).send(createEventPayload()).expect(422);

      const body = response.body as ErrorResponse;
      expectApiError(body, "ONBOARDING_INCOMPLETE");
    });
  });

  describe("GET /events", () => {
    const path = EVENTS_BASE_PATH;

    it("returns 200 and a mapped list of events", async () => {
      const events = [buildEvent(), buildOtherUserEvent({ creatorId: TEST_USER_ID })];
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      prisma.event.findMany.mockResolvedValueOnce(events);

      const response = await request(httpServer).get(path).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<EventResponseBody[]>;
      expect(body.data).toHaveLength(2);
      expect(body.data[0]).toMatchObject(expectedEventResponse(events[0]));
      expect(body.meta.path).toBe(path);
    });

    it("returns how many photos of each event the caller can see", async () => {
      const events = [buildEvent(), buildOtherUserEvent({ creatorId: TEST_USER_ID })];
      const asMember = (event: (typeof events)[number]) => ({
        ...event,
        eventAccesses: [buildParticipantAccess({ eventId: event.id })],
        _count: { eventAccesses: 5 },
      });
      prisma.event.findMany.mockResolvedValueOnce(events).mockResolvedValueOnce(events.map(asMember));
      // usageFor sums storage; the photo count groups READY photos by event.
      prisma.photo.groupBy.mockImplementation(((args: { _count?: unknown }) =>
        Promise.resolve(args._count ? [{ eventId: events[0].id, _count: { _all: 148 } }] : [])) as never);

      const response = await request(httpServer).get(path).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<EventResponseBody[]>;
      expect(body.data.map((event) => event.photoCount)).toEqual([148, 0]);
    });

    it("returns each event with the caller's own role, and invites only on events the caller organizes", async () => {
      const organized = buildEvent();
      const joined = buildOtherUserEvent();
      const accesses = {
        [organized.id]: buildOrganizerAccess(),
        [joined.id]: buildParticipantAccess({ eventId: joined.id }),
      };
      prisma.event.findMany.mockResolvedValueOnce([organized, joined]);
      mockMemberRoles({ [organized.id]: AccessLevel.ORGANIZER, [joined.id]: AccessLevel.PARTICIPANT });
      // The invite lookup reads the caller's membership on each event, with the gallery dates.
      prisma.eventAccess.findUnique.mockImplementation(((args: { where: { userId_eventId: { eventId: string } } }) => {
        const access = accesses[args.where.userId_eventId.eventId];
        const event = access.eventId === organized.id ? organized : joined;
        return Promise.resolve({ ...access, event });
      }) as never);
      prisma.eventInvite.findMany.mockResolvedValue([buildEventInvite(), buildViewerEventInvite()]);

      const response = await request(httpServer).get(path).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<EventResponseBody[]>;
      expect(body.data.map((event) => [event.id, event.accessLevel, event.invites.length])).toEqual([
        [organized.id, AccessLevel.ORGANIZER, 2],
        [joined.id, AccessLevel.PARTICIPANT, 0],
      ]);
      expect(prisma.eventInvite.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.eventInvite.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            eventId: { in: [organized.id] },
            accessLevel: { in: [AccessLevel.PARTICIPANT, AccessLevel.VIEWER] },
          },
        }),
      );
    });

    it("returns 200 and an empty list when the user is not onboarded", async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).get(path).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<EventResponseBody[]>;
      expect(body.data).toEqual([]);
      expect(prisma.event.findMany).not.toHaveBeenCalled();
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).get(path).expect(401);
    });
  });

  describe("POST /events/join", () => {
    const path = `${EVENTS_BASE_PATH}/join`;

    const setupJoinableInvite = (event: Event = buildEvent(), token = TEST_INVITE_TOKEN) => {
      prisma.eventInvite.findUnique.mockResolvedValue(buildEventInvite({ eventId: event.id, token }));
      prisma.event.findUnique.mockResolvedValue(event);
      prisma.$queryRaw.mockResolvedValue([{ suspendedAt: null, underReviewAt: null }]);
      const joined = buildParticipantAccess({ userId: TEST_OTHER_USER_ID, eventId: event.id });
      mockCallerRole(joined);
      prisma.eventAccess.create.mockResolvedValue(joined);
    };

    it("returns 200 and joins using a bare invite token", async () => {
      const event = buildEvent();
      prisma.user.findUnique.mockResolvedValue(buildOtherUserWithDetails());
      setupJoinableInvite(event);

      const response = await request(httpServer)
        .post(path)
        .set(authHeader(TEST_OTHER_ACCESS_TOKEN))
        .send({ invitationUrl: TEST_INVITE_TOKEN })
        .expect(201);

      const body = response.body as WrappedResponse<EventResponseBody>;
      expect(body.data).toMatchObject(expectedEventResponse(event, null, [], AccessLevel.PARTICIPANT));
      expect(prisma.eventInvite.findUnique).toHaveBeenCalledWith({ where: { token: TEST_INVITE_TOKEN } });
      expect(prisma.event.findUnique).toHaveBeenCalledWith({ where: { id: event.id } });
      expect(prisma.eventAccess.create).toHaveBeenCalledWith({
        data: { userId: TEST_OTHER_USER_ID, eventId: event.id, accessLevel: AccessLevel.PARTICIPANT },
      });
    });

    it("extracts the invite token from a full invitation URL", async () => {
      const event = buildEvent();
      prisma.user.findUnique.mockResolvedValue(buildOtherUserWithDetails());
      setupJoinableInvite(event);

      await request(httpServer)
        .post(path)
        .set(authHeader(TEST_OTHER_ACCESS_TOKEN))
        .send({ invitationUrl: buildInvitationUrl(TEST_INVITE_TOKEN) })
        .expect(201);

      expect(prisma.eventInvite.findUnique).toHaveBeenCalledWith({ where: { token: TEST_INVITE_TOKEN } });
      expect(prisma.event.findUnique).toHaveBeenCalledWith({ where: { id: event.id } });
    });

    it("returns 400 when invitationUrl is missing", async () => {
      await request(httpServer).post(path).set(authHeader()).send({}).expect(400);
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).post(path).send({ invitationUrl: TEST_INVITE_TOKEN }).expect(401);
    });

    it("returns 404 when the invitation URL does not match any event", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      prisma.eventInvite.findUnique.mockResolvedValue(null);

      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send({ invitationUrl: "missing-token" })
        .expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
      expect(prisma.event.findUnique).not.toHaveBeenCalled();
    });

    it("returns the unknown-link 404 when an organizer blocked the caller", async () => {
      prisma.user.findUnique.mockResolvedValue(buildOtherUserWithDetails());
      setupJoinableInvite(buildEvent());
      prisma.userBlock.findMany.mockResolvedValue([{ blockerId: TEST_USER_ID, blocked: { details: null } }] as never);

      const response = await request(httpServer)
        .post(path)
        .set(authHeader(TEST_OTHER_ACCESS_TOKEN))
        .send({ invitationUrl: TEST_INVITE_TOKEN })
        .expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
      expect(prisma.eventAccess.create).not.toHaveBeenCalled();
    });

    it("returns 403 with ORGANIZER_BLOCKED_BY_CALLER when the caller blocked an organizer", async () => {
      prisma.user.findUnique.mockResolvedValue(buildOtherUserWithDetails());
      setupJoinableInvite(buildEvent());
      prisma.userBlock.findMany.mockResolvedValue([
        { blockerId: TEST_OTHER_USER_ID, blocked: { details: { name: "Jane Doe" } } },
      ] as never);

      const response = await request(httpServer)
        .post(path)
        .set(authHeader(TEST_OTHER_ACCESS_TOKEN))
        .send({ invitationUrl: TEST_INVITE_TOKEN })
        .expect(403);

      expect(response.body).toMatchObject({
        code: "ORGANIZER_BLOCKED_BY_CALLER",
        message: resolveApiErrorMessage("ORGANIZER_BLOCKED_BY_CALLER", { organizerName: "Jane Doe" }),
      });
      expect(prisma.eventAccess.create).not.toHaveBeenCalled();
    });

    it("returns 403 with REMOVED_FROM_EVENT when an organizer removed the caller", async () => {
      prisma.user.findUnique.mockResolvedValue(buildOtherUserWithDetails());
      setupJoinableInvite(buildEvent());
      prisma.eventBan.findUnique.mockResolvedValue({
        id: "99999999-9999-4999-8999-999999999999",
        eventId: TEST_EVENT_ID,
        userId: TEST_OTHER_USER_ID,
        bannedById: TEST_USER_ID,
        bannedByStaffId: null,
        createdAt: new Date(),
      });

      const response = await request(httpServer)
        .post(path)
        .set(authHeader(TEST_OTHER_ACCESS_TOKEN))
        .send({ invitationUrl: TEST_INVITE_TOKEN })
        .expect(403);

      expectApiError(response.body, "REMOVED_FROM_EVENT");
      expect(prisma.eventAccess.create).not.toHaveBeenCalled();
    });

    it("returns 403 EVENT_GALLERY_CLOSED for an event whose gallery has closed", async () => {
      prisma.user.findUnique.mockResolvedValue(buildOtherUserWithDetails());
      setupJoinableInvite(buildEvent({ galleryClosesAt: new Date(Date.now() - 60_000) }));

      const response = await request(httpServer)
        .post(path)
        .set(authHeader(TEST_OTHER_ACCESS_TOKEN))
        .send({ invitationUrl: TEST_INVITE_TOKEN })
        .expect(403);

      expect(response.body).toMatchObject({ code: "EVENT_GALLERY_CLOSED" });
      expect(prisma.eventAccess.create).not.toHaveBeenCalled();
    });

    it("returns 403 EVENT_MEMBER_LIMIT_REACHED when the event already has 30 members", async () => {
      prisma.user.findUnique.mockResolvedValue(buildOtherUserWithDetails());
      setupJoinableInvite(buildEvent());
      prisma.eventBan.findUnique.mockResolvedValue(null);
      prisma.userBlock.findMany.mockResolvedValue([]);
      prisma.eventAccess.count.mockResolvedValue(30);

      const response = await request(httpServer)
        .post(path)
        .set(authHeader(TEST_OTHER_ACCESS_TOKEN))
        .send({ invitationUrl: TEST_INVITE_TOKEN })
        .expect(403);

      expectOnlyApiError(response.body, "EVENT_MEMBER_LIMIT_REACHED", { limit: 30 });
      expect(response.text).not.toContain(buildFreePlan().id);
      expect(prisma.eventAccess.create).not.toHaveBeenCalled();
    });

    it("returns 403 with EVENT_UNDER_REVIEW while the platform reviews the event", async () => {
      prisma.user.findUnique.mockResolvedValue(buildOtherUserWithDetails());
      setupJoinableInvite(buildEvent({ underReviewAt: new Date("2026-09-20T12:00:00.000Z") }));
      prisma.eventBan.findUnique.mockResolvedValue(null);

      const response = await request(httpServer)
        .post(path)
        .set(authHeader(TEST_OTHER_ACCESS_TOKEN))
        .send({ invitationUrl: TEST_INVITE_TOKEN })
        .expect(403);

      expectApiError(response.body, "EVENT_UNDER_REVIEW");
      expect(prisma.eventAccess.create).not.toHaveBeenCalled();
    });

    it("returns 403 EVENT_SUSPENDED while the platform has the event suspended", async () => {
      prisma.user.findUnique.mockResolvedValue(buildOtherUserWithDetails());
      setupJoinableInvite(buildEvent({ suspendedAt: new Date("2026-09-20T12:00:00.000Z") }));
      prisma.eventBan.findUnique.mockResolvedValue(null);

      const response = await request(httpServer)
        .post(path)
        .set(authHeader(TEST_OTHER_ACCESS_TOKEN))
        .send({ invitationUrl: TEST_INVITE_TOKEN })
        .expect(403);

      expectApiError(response.body, "EVENT_SUSPENDED");
      expect(prisma.eventAccess.create).not.toHaveBeenCalled();
    });

    it("returns 400 when invitationUrl is longer than 255 characters", async () => {
      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send({ invitationUrl: "a".repeat(256) })
        .expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.eventInvite.findUnique).not.toHaveBeenCalled();
    });

    it("returns 409 when the caller has already joined", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithDetails());
      prisma.eventInvite.findUnique.mockResolvedValue(buildEventInvite());
      prisma.event.findUnique.mockResolvedValue(buildEvent());
      prisma.eventAccess.findUnique.mockResolvedValue(buildOrganizerAccess());

      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send({ invitationUrl: TEST_INVITE_TOKEN })
        .expect(409);

      const body = response.body as ErrorResponse;
      expectApiError(body, "ALREADY_A_MEMBER", { eventId: TEST_EVENT_ID });
    });

    it("refuses a join from an account with no termsAcceptedAt", async () => {
      prisma.user.findUnique.mockResolvedValue(buildOtherUserWithDetails({ termsAcceptedAt: null }));
      setupJoinableInvite(buildEvent());

      await request(httpServer)
        .post(path)
        .set(authHeader(TEST_OTHER_ACCESS_TOKEN))
        .send({ invitationUrl: TEST_INVITE_TOKEN })
        .expect(403);

      expect(prisma.eventAccess.create).not.toHaveBeenCalled();
    });

    it("returns 422 when onboarding is incomplete", async () => {
      prisma.user.findUnique.mockResolvedValue(buildUserWithoutDetails());

      const response = await request(httpServer)
        .post(path)
        .set(authHeader())
        .send({ invitationUrl: TEST_INVITE_TOKEN })
        .expect(422);

      const body = response.body as ErrorResponse;
      expectApiError(body, "ONBOARDING_INCOMPLETE");
    });
  });

  describe("GET /events/invites/:token/public", () => {
    const path = (token = TEST_INVITE_TOKEN) => `${EVENTS_BASE_PATH}/invites/${token}/public`;

    const setupInvite = (event: Event = buildEvent()) => {
      prisma.eventInvite.findUnique.mockResolvedValue(buildEventInvite({ eventId: event.id }));
      prisma.event.findUnique.mockResolvedValue(event);
      prisma.eventAccess.findMany.mockResolvedValue([
        { userId: TEST_USER_ID, user: { details: { name: "Jane Doe" } } },
      ] as never);
    };

    it("answers without an access token, with these five fields and nothing else", async () => {
      const event = buildEvent({
        description: "Bring a jacket.",
        galleryClosesAt: new Date("2099-11-17T00:00:00.000Z"),
      });
      setupInvite(event);

      const response = await request(httpServer).get(path()).expect(200);

      expect((response.body as WrappedResponse<unknown>).data).toEqual({
        title: event.title,
        description: "Bring a jacket.",
        date: "2026-08-15",
        hostName: "Jane Doe",
        galleryState: expect.any(String) as string,
      });
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(JSON.stringify(response.body)).not.toContain(TEST_USER_ID);
      expect(JSON.stringify(response.body)).not.toContain(event.id);
    });

    it("says the event is closed once its gallery has closed", async () => {
      setupInvite(buildEvent({ galleryClosesAt: new Date("2020-01-01T00:00:00.000Z") }));

      const response = await request(httpServer).get(path()).expect(200);

      expect((response.body as WrappedResponse<{ galleryState: string }>).data.galleryState).toBe("CLOSED");
    });

    it("returns 404 for an unknown token", async () => {
      prisma.eventInvite.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).get(path("missing-token")).expect(404);

      expectApiError(response.body, NOT_FOUND_CODE);
    });

    it("returns the same 404 for a suspended event, without its title", async () => {
      const event = buildEvent({ suspendedAt: new Date() });
      setupInvite(event);

      const response = await request(httpServer).get(path()).expect(404);

      expectApiError(response.body, NOT_FOUND_CODE);
      expect(JSON.stringify(response.body)).not.toContain(event.title);
    });
  });

  describe("GET /events/invites/:token/preview", () => {
    const path = (token = TEST_INVITE_TOKEN) => `${EVENTS_BASE_PATH}/invites/${token}/preview`;

    type InvitePreviewBody = {
      state: string;
      eventId: string | null;
      title: string | null;
      date: string;
      invitationUrl: string;
      accessLevel: string;
      galleryState: string;
      galleryOpensAt: string;
      galleryClosesAt: string | null;
      memberCount: number;
      memberLimit: number | null;
      host: { userId: string | null; name: string | null } | null;
    };

    const setupPreview = (event: Event = buildEvent(), invite = buildEventInvite({ eventId: event.id })) => {
      prisma.eventInvite.findUnique.mockResolvedValue(invite);
      prisma.event.findUnique.mockResolvedValue(event);
      prisma.eventAccess.findUnique.mockResolvedValue(null);
      prisma.eventBan.findUnique.mockResolvedValue(null);
      prisma.userBlock.findMany.mockResolvedValue([]);
      prisma.eventAccess.findMany.mockResolvedValue([
        { userId: TEST_USER_ID, user: { details: { name: "Jane Doe" } } },
      ] as never);
      prisma.eventAccess.count.mockResolvedValue(24);
    };

    const preview = async (expected: number, token?: string) =>
      request(httpServer).get(path(token)).set(authHeader(TEST_OTHER_ACCESS_TOKEN)).expect(expected);

    it.each([
      ["is being deleted", "deletionStartedAt"],
      ["is suspended", "suspendedAt"],
    ])("never names an organizer whose account %s as the host", async (_, column) => {
      setupPreview();
      const organizers = [
        { userId: TEST_USER_ID, canAct: false, user: { details: { name: "Jane Doe" } } },
        { userId: TEST_TARGET_USER_ID, canAct: true, user: { details: { name: "Target User" } } },
      ];
      // The stand-in applies the query's account filter the way the database would.
      prisma.eventAccess.findMany.mockImplementation(((args: { where: { user?: Record<string, null> } }) =>
        Promise.resolve(organizers.filter((row) => args.where.user?.[column] !== null || row.canAct))) as never);

      const response = await preview(200);

      expect((response.body as WrappedResponse<InvitePreviewBody>).data.host).toEqual({
        userId: null,
        name: "Target User",
      });
      expect(JSON.stringify(response.body)).not.toContain("Jane Doe");
    });

    it("returns 200 with the event's public details and JOINABLE", async () => {
      const event = buildEvent({ galleryClosesAt: new Date("2099-11-17T00:00:00.000Z") });
      setupPreview(event);

      const response = await preview(200);

      const body = response.body as WrappedResponse<InvitePreviewBody>;
      expect(body.data).toEqual({
        state: "JOINABLE",
        eventId: null,
        title: event.title,
        date: "2026-08-15",
        timezone: event.timezone,
        invitationUrl: buildInvitationUrl(TEST_INVITE_TOKEN),
        accessLevel: "PARTICIPANT",
        galleryState: expect.any(String) as string,
        galleryOpensAt: event.galleryOpensAt.toISOString(),
        galleryClosesAt: "2099-11-17T00:00:00.000Z",
        memberCount: 24,
        memberLimit: 30,
        host: { userId: null, name: "Jane Doe" },
      });
      expect(body.data).not.toHaveProperty("coverUrl");
      expect(body.data).not.toHaveProperty("description");
      expect(body.data).not.toHaveProperty("invites");
      expect(prisma.eventInvite.findUnique).toHaveBeenCalledWith({ where: { token: TEST_INVITE_TOKEN } });
      expect(prisma.eventAccess.create).not.toHaveBeenCalled();
    });

    it("says a viewer invite admits VIEWER", async () => {
      setupPreview(buildEvent(), buildViewerEventInvite());

      const response = await preview(200);

      expect((response.body as WrappedResponse<InvitePreviewBody>).data.accessLevel).toBe("VIEWER");
    });

    it("returns 401 without an access token", async () => {
      await request(httpServer).get(path()).expect(401);
    });

    it("returns 404 for an unknown token", async () => {
      prisma.eventInvite.findUnique.mockResolvedValue(null);

      const response = await preview(404, "missing-token");

      expectApiError(response.body, NOT_FOUND_CODE);
    });

    it("returns the unknown-link 404 when an organizer blocked the caller", async () => {
      setupPreview();
      prisma.userBlock.findMany.mockResolvedValue([
        { blockerId: TEST_USER_ID, blockedId: TEST_OTHER_USER_ID, blocked: { details: null } },
      ] as never);

      const response = await preview(404);

      expectApiError(response.body, NOT_FOUND_CODE);
      expect(JSON.stringify(response.body)).not.toContain(buildEvent().title);
    });

    it("returns ALREADY_A_MEMBER with the event's id to a member", async () => {
      setupPreview();
      prisma.eventAccess.findUnique.mockResolvedValue(buildParticipantAccess({ userId: TEST_OTHER_USER_ID }));

      const response = await preview(200);

      expect((response.body as WrappedResponse<InvitePreviewBody>).data).toMatchObject({
        state: "ALREADY_A_MEMBER",
        eventId: TEST_EVENT_ID,
      });
    });

    it.each([
      ["EVENT_GALLERY_CLOSED", () => setupPreview(buildEvent({ galleryClosesAt: new Date(Date.now() - 60_000) }))],
      [
        "REMOVED_FROM_EVENT",
        () => {
          setupPreview();
          prisma.eventBan.findUnique.mockResolvedValue({
            id: "99999999-9999-4999-8999-999999999999",
            eventId: TEST_EVENT_ID,
            userId: TEST_OTHER_USER_ID,
            bannedById: TEST_USER_ID,
            bannedByStaffId: null,
            createdAt: new Date(),
          });
        },
      ],
      ["EVENT_SUSPENDED", () => setupPreview(buildEvent({ suspendedAt: new Date() }))],
      ["EVENT_UNDER_REVIEW", () => setupPreview(buildEvent({ underReviewAt: new Date() }))],
      [
        "EVENT_MEMBER_LIMIT_REACHED",
        () => {
          setupPreview();
          prisma.eventAccess.count.mockResolvedValue(30);
        },
      ],
    ])("returns 200 with state %s", async (state, setup) => {
      setup();

      const response = await preview(200);

      expect((response.body as WrappedResponse<InvitePreviewBody>).data).toMatchObject({ state, eventId: null });
    });

    it.each([
      ["open", {}, "EVENT_SUSPENDED"],
      ["closed", { galleryClosesAt: new Date(Date.now() - 60_000) }, "EVENT_GALLERY_CLOSED"],
    ])("doesn't name a suspended event or its host, with the gallery %s", async (_gallery, gallery, state) => {
      const event = buildEvent({ suspendedAt: new Date(), ...gallery });
      setupPreview(event);

      const response = await preview(200);

      expect((response.body as WrappedResponse<InvitePreviewBody>).data).toMatchObject({
        state,
        title: null,
        host: null,
      });
      expect(JSON.stringify(response.body)).not.toContain(event.title);
      expect(JSON.stringify(response.body)).not.toContain("Jane Doe");
    });

    it("still names a suspended event to its members", async () => {
      const event = buildEvent({ suspendedAt: new Date() });
      setupPreview(event);
      prisma.eventAccess.findUnique.mockResolvedValue(buildParticipantAccess({ userId: TEST_OTHER_USER_ID }));

      const response = await preview(200);

      expect((response.body as WrappedResponse<InvitePreviewBody>).data).toMatchObject({
        state: "ALREADY_A_MEMBER",
        title: event.title,
      });
    });

    it("returns ORGANIZER_BLOCKED_BY_CALLER naming the organizer, so the app can unblock them", async () => {
      setupPreview();
      prisma.userBlock.findMany.mockResolvedValue([
        { blockerId: TEST_OTHER_USER_ID, blockedId: TEST_USER_ID, blocked: { details: { name: "Jane Doe" } } },
      ] as never);

      const response = await preview(200);

      expect((response.body as WrappedResponse<InvitePreviewBody>).data).toMatchObject({
        state: "ORGANIZER_BLOCKED_BY_CALLER",
        host: { userId: TEST_USER_ID, name: "Jane Doe" },
      });
    });
  });

  describe("GET /events/:eventId", () => {
    const path = (eventId = TEST_EVENT_ID) => `${EVENTS_BASE_PATH}/${eventId}`;

    it("returns 200 and a mapped event response", async () => {
      const event = buildEvent();
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(event, [buildOrganizerAccess()]));

      const response = await request(httpServer).get(path()).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<EventResponseBody>;
      expect(body.data).toMatchObject(expectedEventResponse(event));
      expect(body.meta.path).toBe(path());

      expect(prisma.event.findUnique).toHaveBeenCalledWith({
        where: { id: TEST_EVENT_ID },
        include: eventWithCallerAccessInclude(TEST_USER_ID),
      });
    });

    it("returns 400 when eventId is not a valid UUID", async () => {
      await request(httpServer).get(`${EVENTS_BASE_PATH}/not-a-uuid`).set(authHeader()).expect(400);
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).get(path()).expect(401);
    });

    it("returns 404 when the event does not exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).get(path()).set(authHeader()).expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
    });

    it("returns 403 when the caller cannot read the event", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), []));

      const response = await request(httpServer).get(path()).set(authHeader(TEST_OTHER_ACCESS_TOKEN)).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, FORBIDDEN_CODE);
    });

    it("returns the bare 403 to a member who has not onboarded", async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));

      const response = await request(httpServer).get(path()).set(authHeader()).expect(403);

      expectApiError(response.body, FORBIDDEN_CODE);
    });

    it("returns the caller's own role and no invites to a participant", async () => {
      const event = buildEvent();
      const participant = buildParticipantAccess();
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(event, [participant]));
      mockCallerRole(participant);
      prisma.eventInvite.findMany.mockResolvedValue([buildEventInvite(), buildViewerEventInvite()]);

      const response = await request(httpServer).get(path()).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<EventResponseBody>;
      expect(body.data.accessLevel).toBe(AccessLevel.PARTICIPANT);
      expect(body.data.invites).toEqual([]);
      expect(prisma.eventInvite.findMany).not.toHaveBeenCalled();
    });
  });

  describe("PATCH /events/:eventId", () => {
    const path = (eventId = TEST_EVENT_ID) => `${EVENTS_BASE_PATH}/${eventId}`;

    it("returns 200 and a mapped updated event", async () => {
      const payload = updateEventPayload();
      const updatedEvent: Event = { ...buildEvent(), title: payload.title! };
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      prisma.event.update.mockResolvedValue(updatedEvent);

      const response = await request(httpServer).patch(path()).set(authHeader()).send(payload).expect(200);

      const body = response.body as WrappedResponse<EventResponseBody>;
      expect(body.data.title).toBe(payload.title);
      expect(body.meta.path).toBe(path());
    });

    it("returns 200 and reschedules an upcoming event", async () => {
      const day = 24 * 60 * 60 * 1000;
      const ymd = new Date(Date.now() + 30 * day).toISOString().slice(0, 10);
      const date = new Date(`${ymd}T00:00:00.000Z`);
      const open = gallerySchedule(ymd, "UTC", 30);
      const next = gallerySchedule(ymd, "UTC", 14);
      const upcoming = buildEvent({
        date,
        timezone: "UTC",
        galleryWindowDays: 30,
        galleryOpensAt: open.galleryOpensAt,
        galleryClosesAt: open.galleryClosesAt,
      });
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(upcoming, [buildOrganizerAccess()]));
      // Read again under its lock.
      prisma.event.findUniqueOrThrow.mockResolvedValue(upcoming);
      prisma.event.update.mockResolvedValue({ ...upcoming, galleryWindowDays: 14, ...next });

      const response = await request(httpServer)
        .patch(path())
        .set(authHeader())
        .send({ galleryWindowDays: 14 })
        .expect(200);

      expect(prisma.event.update).toHaveBeenCalledWith({
        where: { id: TEST_EVENT_ID },
        data: {
          date,
          timezone: "UTC",
          galleryWindowDays: 14,
          galleryOpensAt: next.galleryOpensAt,
          galleryClosesAt: next.galleryClosesAt,
        },
      });
      expect((response.body as WrappedResponse<EventResponseBody>).data).toMatchObject({
        galleryState: "UPCOMING",
        galleryWindowDays: 14,
      });
    });

    it("returns 200 and removes the description when it is null", async () => {
      const event = buildEvent({ description: "Bring a dish" });
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(event, [buildOrganizerAccess()]));
      prisma.event.update.mockResolvedValue({ ...event, description: null });

      await request(httpServer).patch(path()).set(authHeader()).send({ description: null }).expect(200);

      expect(prisma.event.update).toHaveBeenCalledWith({ where: { id: TEST_EVENT_ID }, data: { description: null } });
    });

    it("returns 403 EVENT_SCHEDULE_LOCKED for a new date once the gallery has opened", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      prisma.event.findUniqueOrThrow.mockResolvedValue(buildEvent());

      const response = await request(httpServer)
        .patch(path())
        .set(authHeader())
        .send({ date: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10) })
        .expect(403);

      expect(response.body).toMatchObject({ code: "EVENT_SCHEDULE_LOCKED" });
      expect(prisma.event.update).not.toHaveBeenCalled();
    });

    it("returns 400 when the payload fails validation", async () => {
      await request(httpServer).patch(path()).set(authHeader()).send({ title: "" }).expect(400);
    });

    it("returns 400, not 500, when title is null", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      // What the database client does with null for a required column.
      prisma.event.update.mockRejectedValue(
        new Prisma.PrismaClientValidationError("Argument `title` must not be null.", {
          clientVersion: Prisma.prismaVersion.client,
        }),
      );

      const response = await request(httpServer).patch(path()).set(authHeader()).send({ title: null }).expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.event.update).not.toHaveBeenCalled();
    });

    it("returns 400, not 500, when timezone is null", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));

      const response = await request(httpServer).patch(path()).set(authHeader()).send({ timezone: null }).expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.event.update).not.toHaveBeenCalled();
    });

    it.each([
      ["planId", "f0000000-0000-4000-8000-000000000002"],
      ["coverS3Key", COVER_S3_KEY],
      ["invitationUrl", "chosen-token"],
    ])("returns 400 when the body tries to set %s", async (field, value) => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));

      const response = await request(httpServer)
        .patch(path())
        .set(authHeader())
        .send({ ...updateEventPayload(), [field]: value })
        .expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.event.update).not.toHaveBeenCalled();
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).patch(path()).send(updateEventPayload()).expect(401);
    });

    it("returns 403 when the caller is a participant", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildParticipantAccess()]));

      const response = await request(httpServer).patch(path()).set(authHeader()).send(updateEventPayload()).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "ORGANIZER_ONLY", { action: "update", subject: "Event" });
    });

    it("returns 404 when the event does not exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).patch(path()).set(authHeader()).send(updateEventPayload()).expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
    });
  });

  describe("POST /events/:eventId/deactivate", () => {
    const path = (eventId = TEST_EVENT_ID) => `${EVENTS_BASE_PATH}/${eventId}/deactivate`;

    it("returns 200 with the event, closed now without photos to save, and recording who deactivated it", async () => {
      const deactivatedAt = new Date();
      const deactivated = buildEvent({ galleryClosesAt: deactivatedAt, deactivatedAt, deactivatedById: TEST_USER_ID });
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      prisma.photo.count.mockResolvedValue(0);
      prisma.event.updateMany.mockResolvedValue({ count: 1 });
      prisma.event.findUniqueOrThrow.mockResolvedValue(deactivated);

      const response = await request(httpServer).post(path()).set(authHeader()).expect(200);

      expect((response.body as WrappedResponse<EventResponseBody>).data).toMatchObject({
        galleryState: "CLOSED",
        galleryClosesAt: deactivatedAt.toISOString(),
        deactivatedAt: deactivatedAt.toISOString(),
        invites: [],
      });
      expect(prisma.event.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ id: TEST_EVENT_ID, galleryClosedAt: null }) as unknown,
        data: {
          galleryClosesAt: expect.any(Date) as unknown,
          deactivatedAt: expect.any(Date) as unknown,
          deactivatedById: TEST_USER_ID,
        },
      });
    });

    it("returns 403 when the caller is a participant", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildParticipantAccess()]));

      const response = await request(httpServer).post(path()).set(authHeader()).expect(403);

      expectApiError(response.body, "ORGANIZER_ONLY", { action: "update", subject: "Event" });
      expect(prisma.event.updateMany).not.toHaveBeenCalled();
    });

    it("returns 404 when the event does not exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      await request(httpServer).post(path()).set(authHeader()).expect(404);
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).post(path()).expect(401);
    });
  });

  describe("DELETE /events/:eventId", () => {
    const path = (eventId = TEST_EVENT_ID) => `${EVENTS_BASE_PATH}/${eventId}`;
    /** Only a closed event can be deleted; this one was deactivated an hour ago. */
    const deactivatedEvent = () => {
      const anHourAgo = new Date(Date.now() - 60 * 60 * 1000);
      return buildEvent({ galleryClosesAt: anHourAgo, deactivatedAt: anHourAgo, deactivatedById: TEST_USER_ID });
    };

    beforeEach(() => {
      // Nothing for moderation to keep unless a test says otherwise.
      prisma.$queryRaw.mockResolvedValue([{ underReviewAt: null }]);
      prisma.report.count.mockResolvedValue(0);
    });

    it.each<[string, string, () => void]>([
      ["under review", "EVENT_UNDER_REVIEW", () => prisma.$queryRaw.mockResolvedValue([{ underReviewAt: new Date() }])],
      ["with an OPEN report", "EVENT_HAS_OPEN_REPORTS", () => prisma.report.count.mockResolvedValue(1)],
    ])("returns 403 for a closed event %s (%s), deleting nothing", async (_, code, arrange) => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(deactivatedEvent(), [buildOrganizerAccess()]));
      arrange();

      const response = await request(httpServer).delete(path()).set(authHeader()).expect(403);

      expect(response.body).toMatchObject({ code });
      expect(prisma.event.delete).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it("returns 403 EVENT_SUSPENDED for a suspended event, closed or not, deleting nothing", async () => {
      for (const event of [deactivatedEvent(), buildEvent()]) {
        prisma.event.findUnique.mockResolvedValue(
          eventWithCallerAccess({ ...event, suspendedAt: new Date() }, [buildOrganizerAccess()]),
        );

        const response = await request(httpServer).delete(path()).set(authHeader()).expect(403);

        expectApiError(response.body, "EVENT_SUSPENDED");
      }
      expect(prisma.event.delete).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it("returns 403 EVENT_STILL_ACTIVE for an event that hasn't closed, deleting nothing", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));

      const response = await request(httpServer).delete(path()).set(authHeader()).expect(403);

      expect(response.body).toMatchObject({ code: "EVENT_STILL_ACTIVE" });
      expect(prisma.event.delete).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it("returns 204 when the organizer deletes the event", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(deactivatedEvent(), [buildOrganizerAccess()]));
      prisma.event.delete.mockResolvedValue(buildEvent());

      await request(httpServer).delete(path()).set(authHeader()).expect(204);

      expect(prisma.event.delete).toHaveBeenCalledWith({ where: { id: TEST_EVENT_ID } });
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it("returns 204 and purges the event's photo objects from S3 after the rows are gone", async () => {
      const s3Keys = [`photos/${TEST_USER_ID}/${TEST_EVENT_ID}/a`, `photos/${TEST_USER_ID}/${TEST_EVENT_ID}/b`];
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(deactivatedEvent(), [buildOrganizerAccess()]));
      prisma.photo.findMany.mockResolvedValue(s3Keys.map((s3Key) => ({ s3Key })) as never);
      prisma.event.delete.mockResolvedValue(buildEvent());
      s3Service.deleteObjects.mockResolvedValue({ deleted: s3Keys, failed: [] });

      await request(httpServer).delete(path()).set(authHeader()).expect(204);

      expect(prisma.photo.findMany).toHaveBeenCalledWith({
        where: { eventId: TEST_EVENT_ID },
        select: { s3Key: true },
      });
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(...s3Keys));
      expect(prisma.event.delete.mock.invocationCallOrder[0]).toBeLessThan(
        s3Service.deleteObjects.mock.invocationCallOrder[0],
      );
    });

    it("returns 204 and purges the event's cover object along with its photos", async () => {
      const photoKey = `photos/${TEST_USER_ID}/${TEST_EVENT_ID}/a`;
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(deactivatedEvent(), [buildOrganizerAccess()]));
      prisma.photo.findMany.mockResolvedValue([{ s3Key: photoKey }] as never);
      prisma.event.delete.mockResolvedValue(buildEvent({ coverS3Key: COVER_S3_KEY }));

      await request(httpServer).delete(path()).set(authHeader()).expect(204);

      expect(s3Service.deleteObjects).toHaveBeenCalledTimes(1);
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives(photoKey, COVER_S3_KEY));
    });

    it("returns 204 even when the S3 purge fails, leaving the objects to the reconciler", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(deactivatedEvent(), [buildOrganizerAccess()]));
      prisma.photo.findMany.mockResolvedValue([{ s3Key: `photos/${TEST_USER_ID}/${TEST_EVENT_ID}/a` }] as never);
      prisma.event.delete.mockResolvedValue(buildEvent());
      s3Service.deleteObjects.mockRejectedValue(new Error("s3 down"));

      await request(httpServer).delete(path()).set(authHeader()).expect(204);

      expect(prisma.event.delete).toHaveBeenCalledTimes(1);
    });

    it("returns 401 when the access token is missing", async () => {
      await request(httpServer).delete(path()).expect(401);
    });

    it("returns 403 when the caller is a participant", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildParticipantAccess()]));

      const response = await request(httpServer).delete(path()).set(authHeader()).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "ORGANIZER_ONLY", { action: "delete", subject: "Event" });
    });

    it("returns 404 when the event does not exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).delete(path()).set(authHeader()).expect(404);

      expectApiError(response.body, NOT_FOUND_CODE);
      expect(prisma.event.delete).not.toHaveBeenCalled();
    });

    it("returns the bare 403 to a non-member, deleting nothing", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(deactivatedEvent(), []));

      const response = await request(httpServer).delete(path()).set(authHeader(TEST_OTHER_ACCESS_TOKEN)).expect(403);

      expectApiError(response.body, FORBIDDEN_CODE);
      expect(prisma.event.delete).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });
  });

  describe("POST /events/:eventId/leave", () => {
    const path = (eventId = TEST_EVENT_ID) => `${EVENTS_BASE_PATH}/${eventId}/leave`;

    it("with ?photos=DELETE, deletes the leaver's photos in the event and purges them", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildParticipantAccess()]));
      prisma.$queryRaw.mockResolvedValue([buildEvent()]);
      prisma.eventAccess.delete.mockResolvedValue(buildParticipantAccess());
      prisma.photo.findMany.mockResolvedValue([{ id: TEST_PHOTO_ID, s3Key: "photos/u/e/p", sizeBytes: 1000 }] as never);
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
      prisma.report.updateMany.mockResolvedValue({ count: 0 });
      s3Service.deleteObjects.mockResolvedValue({ deleted: ["photos/u/e/p"], failed: [] });

      await request(httpServer).post(path()).query({ photos: "DELETE" }).set(authHeader()).expect(204);

      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [TEST_PHOTO_ID] } } });
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives("photos/u/e/p"));
      expect(prisma.eventBan.upsert).not.toHaveBeenCalled();
    });

    it("keeps the leaver's photos by default", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildParticipantAccess()]));
      prisma.eventAccess.delete.mockResolvedValue(buildParticipantAccess());

      await request(httpServer).post(path()).set(authHeader()).expect(204);

      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it("returns 400 for an unknown photos value", async () => {
      await request(httpServer).post(path()).query({ photos: "MAYBE" }).set(authHeader()).expect(400);

      expect(prisma.eventAccess.delete).not.toHaveBeenCalled();
    });

    it("returns 204 when a participant leaves the event", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildParticipantAccess()]));
      prisma.eventAccess.delete.mockResolvedValue(buildParticipantAccess());

      await request(httpServer).post(path()).set(authHeader()).expect(204);

      expect(prisma.eventAccess.delete).toHaveBeenCalledWith({
        where: { userId_eventId: { userId: TEST_USER_ID, eventId: TEST_EVENT_ID } },
      });
    });

    it("returns 403 when the caller is not a member", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), []));

      const response = await request(httpServer).post(path()).set(authHeader()).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "NOT_A_MEMBER", { eventId: TEST_EVENT_ID });
    });

    it("returns 422 when the sole organizer attempts to leave", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      prisma.eventAccess.findUnique.mockResolvedValue(buildOrganizerAccess());
      prisma.eventAccess.count.mockResolvedValue(0);

      const response = await request(httpServer).post(path()).set(authHeader()).expect(422);

      const body = response.body as ErrorResponse;
      expectApiError(body, "LAST_ORGANIZER", { eventId: TEST_EVENT_ID });
    });

    it("returns 404 when the event does not exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).post(path()).set(authHeader()).expect(404);

      expectApiError(response.body, NOT_FOUND_CODE);
      expect(prisma.eventAccess.delete).not.toHaveBeenCalled();
    });
  });

  describe("GET /events/:eventId/participants", () => {
    const path = (eventId = TEST_EVENT_ID) => `${EVENTS_BASE_PATH}/${eventId}/participants`;

    it("returns 200 and a mapped participant roster", async () => {
      const organizerRow = buildEventAccessWithUser(buildOrganizerAccess(), buildUserWithDetails());
      const target = buildTargetUserWithDetails();
      const avatarS3Key = `avatars/${TEST_TARGET_USER_ID}/99999999-9999-9999-9999-999999999999`;
      const targetRow = buildEventAccessWithUser(
        buildTargetParticipantAccess(),
        { ...target, details: { ...target.details!, avatarS3Key } },
        {
          blockedByCaller: true,
        },
      );
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      prisma.eventAccess.findMany.mockResolvedValue([organizerRow, targetRow]);
      s3Service.getPresignedDownloadUrl.mockResolvedValue("https://s3.example/avatar?sig=1");

      const response = await request(httpServer).get(path()).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<ParticipantResponseBody[]>;
      // The flag marks who the caller blocked; nothing in the row says who blocked the caller.
      expect(body.data).toEqual([
        {
          userId: TEST_USER_ID,
          username: "jane.doe",
          name: "Jane Doe",
          accessLevel: AccessLevel.ORGANIZER,
          avatarUrl: null,
          isBlockedByCaller: false,
          photoCount: 0,
        },
        {
          userId: TEST_TARGET_USER_ID,
          username: "target",
          name: "Target User",
          accessLevel: AccessLevel.PARTICIPANT,
          avatarUrl: "https://s3.example/avatar?sig=1",
          isBlockedByCaller: true,
          photoCount: 0,
        },
      ]);
      // One presign for the one member with an avatar, and the key never leaves the API.
      expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledTimes(1);
      expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledWith(expect.objectContaining({ key: avatarS3Key }));
      expect(JSON.stringify(body.data)).not.toContain("avatarS3Key");
      expect(prisma.eventAccess.findMany).toHaveBeenCalledWith({
        where: { eventId: TEST_EVENT_ID, user: { deletionStartedAt: null } },
        include: eventAccessWithUserInclude(TEST_USER_ID),
        orderBy: { createdAt: "asc" },
      });
    });

    it("leaves out a member whose account is being deleted", async () => {
      const organizerRow = buildEventAccessWithUser(buildOrganizerAccess(), buildUserWithDetails());
      const leavingRow = buildEventAccessWithUser(
        buildTargetParticipantAccess(),
        { ...buildTargetUserWithDetails(), deletionStartedAt: new Date("2026-06-10T12:00:00.000Z") },
        { blockedByCaller: false },
      );
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      // The stand-in applies the query's account filter the way the database would.
      prisma.eventAccess.findMany.mockImplementation(((args: { where: { user?: { deletionStartedAt: null } } }) =>
        Promise.resolve(
          [organizerRow, leavingRow].filter((row) => !args.where.user || row.user.deletionStartedAt === null),
        )) as never);

      const response = await request(httpServer).get(path()).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<ParticipantResponseBody[]>;
      expect(body.data.map((participant) => participant.userId)).toEqual([TEST_USER_ID]);
    });

    it("returns 403 when the caller cannot read the event", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), []));

      const response = await request(httpServer).get(path()).set(authHeader(TEST_OTHER_ACCESS_TOKEN)).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, FORBIDDEN_CODE);
    });

    it("returns 404 when the event does not exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).get(path()).set(authHeader()).expect(404);

      expectApiError(response.body, NOT_FOUND_CODE);
      expect(prisma.eventAccess.findMany).not.toHaveBeenCalled();
    });
  });

  describe("PUT /events/:eventId/participants/:targetUserId/access", () => {
    const path = (targetUserId = TEST_TARGET_USER_ID) =>
      `${EVENTS_BASE_PATH}/${TEST_EVENT_ID}/participants/${targetUserId}/access`;

    it("returns 200 and the updated participant response", async () => {
      const targetAccessWithUser = buildEventAccessWithUser(
        buildTargetParticipantAccess({ accessLevel: AccessLevel.ORGANIZER }),
        buildTargetUserWithDetails(),
      );
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      prisma.eventAccess.findUnique.mockResolvedValue(
        buildEventAccessWithUser(buildTargetParticipantAccess(), buildTargetUserWithDetails()),
      );
      prisma.eventAccess.update.mockResolvedValue(targetAccessWithUser);

      const response = await request(httpServer)
        .put(path())
        .set(authHeader())
        .send({ accessLevel: AccessLevel.ORGANIZER })
        .expect(200);

      const body = response.body as WrappedResponse<ParticipantResponseBody>;
      expect(body.data).toEqual({
        userId: TEST_TARGET_USER_ID,
        username: "target",
        name: "Target User",
        accessLevel: AccessLevel.ORGANIZER,
        avatarUrl: null,
        isBlockedByCaller: false,
        photoCount: 0,
      });
    });

    it("returns 403 when the caller tries to modify their own access", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));

      const response = await request(httpServer)
        .put(path(TEST_USER_ID))
        .set(authHeader())
        .send({ accessLevel: AccessLevel.PARTICIPANT })
        .expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "CANNOT_CHANGE_OWN_ROLE");
    });

    it("returns 403 when the caller is a participant", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildParticipantAccess()]));

      const response = await request(httpServer)
        .put(path())
        .set(authHeader())
        .send({ accessLevel: AccessLevel.VIEWER })
        .expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "ORGANIZER_ONLY", { action: "update", subject: "Event" });
    });

    it.each([
      ["missing", {}],
      ["not one of the roles", { accessLevel: "OWNER" }],
    ])("returns 400 when accessLevel is %s", async (_, body) => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));

      const response = await request(httpServer).put(path()).set(authHeader()).send(body).expect(400);

      expectApiError(response.body, BAD_REQUEST_CODE);
      expect(prisma.eventAccess.update).not.toHaveBeenCalled();
    });

    it("returns 403 TARGET_NOT_A_MEMBER for someone who is not in the event", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      prisma.eventAccess.findUnique.mockResolvedValue(null);

      const response = await request(httpServer)
        .put(path())
        .set(authHeader())
        .send({ accessLevel: AccessLevel.VIEWER })
        .expect(403);

      expectApiError(response.body, "TARGET_NOT_A_MEMBER", { userId: TEST_TARGET_USER_ID, eventId: TEST_EVENT_ID });
      expect(prisma.eventAccess.update).not.toHaveBeenCalled();
    });
  });

  describe("DELETE /events/:eventId/participants/:targetUserId", () => {
    const path = (targetUserId = TEST_TARGET_USER_ID) =>
      `${EVENTS_BASE_PATH}/${TEST_EVENT_ID}/participants/${targetUserId}`;

    const setupRemove = () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      prisma.eventAccess.findUnique.mockResolvedValue(buildTargetParticipantAccess());
      prisma.eventAccess.deleteMany.mockResolvedValue({ count: 1 });
      // No reports filed by the removed member.
      prisma.report.updateMany.mockResolvedValue({ count: 0 });
      prisma.$queryRaw.mockResolvedValue([]);
    };

    it("returns 204, removes the participant, bans them, and keeps their photos by default", async () => {
      setupRemove();

      await request(httpServer).delete(path()).set(authHeader()).expect(204);

      expect(prisma.eventAccess.deleteMany).toHaveBeenCalledWith({
        where: { eventId: TEST_EVENT_ID, userId: TEST_TARGET_USER_ID },
      });
      expect(prisma.eventBan.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: { eventId: TEST_EVENT_ID, userId: TEST_TARGET_USER_ID, bannedById: TEST_USER_ID },
        }),
      );
      expect(prisma.photo.deleteMany).not.toHaveBeenCalled();
      expect(s3Service.deleteObjects).not.toHaveBeenCalled();
    });

    it("with ?photos=DELETE, deletes the participant's photos in the event and purges their objects", async () => {
      setupRemove();
      prisma.photo.findMany.mockResolvedValue([{ id: TEST_PHOTO_ID, s3Key: "photos/u/e/p", sizeBytes: 1000 }] as never);
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
      prisma.report.updateMany.mockResolvedValue({ count: 0 });
      s3Service.deleteObjects.mockResolvedValue({ deleted: ["photos/u/e/p"], failed: [] });

      await request(httpServer).delete(path()).query({ photos: "DELETE" }).set(authHeader()).expect(204);

      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [TEST_PHOTO_ID] } } });
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives("photos/u/e/p"));
    });

    it("returns 400 for an unknown photos value", async () => {
      await request(httpServer).delete(path()).query({ photos: "SOMETIMES" }).set(authHeader()).expect(400);

      expect(prisma.eventAccess.deleteMany).not.toHaveBeenCalled();
    });

    it("returns 403 when the caller tries to remove themselves", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));

      const response = await request(httpServer).delete(path(TEST_USER_ID)).set(authHeader()).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "CANNOT_REMOVE_SELF");
    });

    it("returns 422 when removing the sole organizer", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      prisma.eventAccess.findUnique.mockResolvedValue(buildOrganizerAccess({ userId: TEST_TARGET_USER_ID }));
      prisma.eventAccess.count.mockResolvedValue(0);

      const response = await request(httpServer).delete(path()).set(authHeader()).expect(422);

      const body = response.body as ErrorResponse;
      expectApiError(body, "LAST_ORGANIZER", { eventId: TEST_EVENT_ID });
    });

    it("returns 403 TARGET_NOT_A_MEMBER for someone who is not in the event", async () => {
      setupRemove();
      prisma.eventAccess.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).delete(path()).set(authHeader()).expect(403);

      expectApiError(response.body, "TARGET_NOT_A_MEMBER", { userId: TEST_TARGET_USER_ID, eventId: TEST_EVENT_ID });
      expect(prisma.eventAccess.deleteMany).not.toHaveBeenCalled();
      expect(prisma.eventBan.upsert).not.toHaveBeenCalled();
    });

    it("returns 204 even when purging the removed member's photos from S3 fails", async () => {
      setupRemove();
      prisma.photo.findMany.mockResolvedValue([{ id: TEST_PHOTO_ID, s3Key: "photos/u/e/p", sizeBytes: 1000 }] as never);
      prisma.photo.deleteMany.mockResolvedValue({ count: 1 });
      s3Service.deleteObjects.mockRejectedValue(new Error("s3 down"));

      await request(httpServer).delete(path()).query({ photos: "DELETE" }).set(authHeader()).expect(204);

      // The rows are gone and the ban stands; the objects are left for the reconciler.
      expect(prisma.photo.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [TEST_PHOTO_ID] } } });
      expect(prisma.eventBan.upsert).toHaveBeenCalled();
      expect(s3Service.deleteObjects).toHaveBeenCalledWith(withPhotoDerivatives("photos/u/e/p"));
    });
  });

  describe("GET /events/:eventId/bans", () => {
    const path = `${EVENTS_BASE_PATH}/${TEST_EVENT_ID}/bans`;

    it("returns 200 with the bans, newest first, for an organizer", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      prisma.eventBan.findMany.mockResolvedValue([
        {
          id: "99999999-9999-4999-8999-999999999999",
          eventId: TEST_EVENT_ID,
          userId: TEST_TARGET_USER_ID,
          bannedById: TEST_USER_ID,
          bannedByStaffId: null,
          createdAt: new Date("2026-06-10T12:00:00.000Z"),
          user: { details: { name: "Sam", username: "sam" } },
        },
      ] as never);

      const response = await request(httpServer).get(path).set(authHeader()).expect(200);

      const body = response.body as WrappedResponse<{ items: unknown[] }>;
      expect(body.data.items).toEqual([{ userId: TEST_TARGET_USER_ID, name: "Sam", username: "sam" }]);
    });

    it("returns 403 for a participant", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildParticipantAccess()]));

      await request(httpServer).get(path).set(authHeader()).expect(403);

      expect(prisma.eventBan.findMany).not.toHaveBeenCalled();
    });
  });

  describe("DELETE /events/:eventId/bans/:userId", () => {
    const path = `${EVENTS_BASE_PATH}/${TEST_EVENT_ID}/bans/${TEST_TARGET_USER_ID}`;

    it("returns 204 and lifts the ban for an organizer", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      prisma.eventBan.deleteMany.mockResolvedValue({ count: 1 });

      await request(httpServer).delete(path).set(authHeader()).expect(204);

      expect(prisma.eventBan.deleteMany).toHaveBeenCalledWith({
        where: { eventId: TEST_EVENT_ID, userId: TEST_TARGET_USER_ID },
      });
    });

    it("returns 204 when there was no ban", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      prisma.eventBan.deleteMany.mockResolvedValue({ count: 0 });

      await request(httpServer).delete(path).set(authHeader()).expect(204);
    });

    it("returns 403 for a participant", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildParticipantAccess()]));

      await request(httpServer).delete(path).set(authHeader()).expect(403);

      expect(prisma.eventBan.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe("POST /events/:eventId/regenerate-url", () => {
    const path = (eventId = TEST_EVENT_ID) => `${EVENTS_BASE_PATH}/${eventId}/regenerate-url`;

    const setupOrganizerRegenerate = (updatedInvitationUrl = "new-invite-token") => {
      const participantInvite = buildEventInvite();
      const updatedEvent = buildEvent({ invitationUrl: updatedInvitationUrl });
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      prisma.eventInvite.findUnique.mockResolvedValue(participantInvite);
      prisma.eventInvite.update.mockResolvedValue({ ...participantInvite, token: updatedInvitationUrl });
      prisma.event.update.mockResolvedValue(updatedEvent);
      return updatedEvent;
    };

    it("returns 200 and a mapped event with a new invitation URL", async () => {
      const updatedEvent = setupOrganizerRegenerate();

      const response = await request(httpServer).post(path()).set(authHeader()).expect(201);

      const body = response.body as WrappedResponse<EventResponseBody>;
      expect(body.data.invitationUrl).toBe(buildInvitationUrl("new-invite-token"));
      expect(body.data.invites).toEqual([]);
      expect(body.meta.path).toBe(path());
      expect(prisma.eventInvite.findUnique).toHaveBeenCalledWith({
        where: { eventId_accessLevel: { eventId: TEST_EVENT_ID, accessLevel: AccessLevel.PARTICIPANT } },
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.eventInvite.update).toHaveBeenCalledTimes(1);
      expect(prisma.event.update).toHaveBeenCalledWith({
        where: { id: TEST_EVENT_ID },
        data: { invitationUrl: expect.any(String) as string },
      });
      expect(updatedEvent.invitationUrl).toBe("new-invite-token");
    });

    it("returns 403 when the caller is a participant", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildParticipantAccess()]));

      const response = await request(httpServer).post(path()).set(authHeader()).expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "ORGANIZER_ONLY", { action: "update", subject: "Event" });
    });

    it("returns 404 when the event does not exist", async () => {
      prisma.event.findUnique.mockResolvedValue(null);

      const response = await request(httpServer).post(path()).set(authHeader()).expect(404);

      const body = response.body as ErrorResponse;
      expectApiError(body, NOT_FOUND_CODE);
    });
  });

  describe("POST /events/:eventId/invites/:accessLevel/regenerate", () => {
    const path = (accessLevel: AccessLevel = AccessLevel.VIEWER, eventId = TEST_EVENT_ID) =>
      `${EVENTS_BASE_PATH}/${eventId}/invites/${accessLevel}/regenerate`;

    it("returns 400 for ORGANIZER: organizer links don't exist", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));

      await request(httpServer).post(path(AccessLevel.ORGANIZER)).set(authHeader()).expect(400);

      expect(prisma.eventInvite.update).not.toHaveBeenCalled();
    });

    it("returns 201 and rotates a VIEWER invite without changing Event.invitationUrl", async () => {
      const event = buildEvent();
      const viewerInvite = buildViewerEventInvite();
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(event, [buildOrganizerAccess()]));
      prisma.eventInvite.findUnique.mockResolvedValue(viewerInvite);
      prisma.eventInvite.update.mockResolvedValue({ ...viewerInvite, token: "rotated-viewer-token" });
      prisma.event.findUniqueOrThrow.mockResolvedValue(event);

      const response = await request(httpServer).post(path(AccessLevel.VIEWER)).set(authHeader()).expect(201);

      const body = response.body as WrappedResponse<EventResponseBody>;
      expect(body.data.invitationUrl).toBe(buildInvitationUrl(TEST_INVITE_TOKEN));
      expect(body.data.invites).toEqual([]);
      expect(prisma.eventInvite.findUnique).toHaveBeenCalledWith({
        where: { eventId_accessLevel: { eventId: TEST_EVENT_ID, accessLevel: AccessLevel.VIEWER } },
      });
      expect(prisma.eventInvite.update).toHaveBeenCalledWith({
        where: { id: viewerInvite.id },
        data: { token: expect.any(String) as string },
      });
      expect(prisma.event.update).not.toHaveBeenCalled();
      expect(prisma.event.findUniqueOrThrow).toHaveBeenCalledWith({ where: { id: TEST_EVENT_ID } });
      expect(body.meta.path).toBe(path(AccessLevel.VIEWER));
    });
  });

  describe("cover", () => {
    const uploadUrlPath = (eventId = TEST_EVENT_ID) => `${EVENTS_BASE_PATH}/${eventId}/cover/upload-url`;
    const coverPath = (eventId = TEST_EVENT_ID) => `${EVENTS_BASE_PATH}/${eventId}/cover`;

    const organizedEvent = (coverS3Key: string | null) =>
      eventWithCallerAccess(buildEvent({ coverS3Key }), [buildOrganizerAccess()]);

    const uploadedObject = (contentType = "image/jpeg") => ({
      exists: true,
      contentType,
      sizeBytes: 2048,
      lastModified: new Date(),
    });

    // Every cover route authorizes like PATCH /events/:eventId: 404 for a
    // missing event, 403 for anyone who may not update it, member or not.
    const itAuthorizesLikeAnEventUpdate = (send: (headers: Record<string, string>) => request.Test) => {
      const expectNothingTouched = () => {
        expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
        expect(s3Service.headObject).not.toHaveBeenCalled();
        expect(s3Service.deleteObject).not.toHaveBeenCalled();
        expect(prisma.event.updateMany).not.toHaveBeenCalled();
      };

      it("returns 401 when the access token is missing", async () => {
        await send({}).expect(401);

        expectNothingTouched();
      });

      it("returns 403 when the caller is a member but not an organizer", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildParticipantAccess()]));

        const response = await send(authHeader()).expect(403);

        expectApiError(response.body, "ORGANIZER_ONLY", { action: "update", subject: "Event" });
        expectNothingTouched();
      });

      it("returns the bare 403 when the caller is not a member at all", async () => {
        prisma.user.findUnique.mockResolvedValue(buildOtherUserWithDetails());
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), []));

        const response = await send(authHeader(TEST_OTHER_ACCESS_TOKEN)).expect(403);

        expectApiError(response.body, FORBIDDEN_CODE);
        expectNothingTouched();
      });

      it("returns 404 when the event does not exist", async () => {
        prisma.event.findUnique.mockResolvedValue(null);

        const response = await send(authHeader()).expect(404);

        expectApiError(response.body, NOT_FOUND_CODE);
        expectNothingTouched();
      });
    };

    describe("coverUrl on event reads", () => {
      it("returns a presigned coverUrl on the single read and never the S3 key", async () => {
        const event = buildEvent({ coverS3Key: COVER_S3_KEY });
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(event, [buildViewerAccess()]));
        mockCallerRole(buildViewerAccess());

        const response = await request(httpServer)
          .get(`${EVENTS_BASE_PATH}/${TEST_EVENT_ID}`)
          .set(authHeader())
          .expect(200);

        const body = response.body as WrappedResponse<EventResponseBody>;
        expect(body.data).toEqual(expectedEventResponse(event, COVER_URL, [], AccessLevel.VIEWER));
        expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledWith(expect.objectContaining({ key: COVER_S3_KEY }));
        expect(JSON.stringify(response.body)).not.toContain("coverS3Key");
      });

      it("returns a coverUrl per listed event from the one list query", async () => {
        const events = [buildEvent({ coverS3Key: COVER_S3_KEY }), buildOtherUserEvent()];
        prisma.event.findMany.mockResolvedValueOnce(events);

        const response = await request(httpServer).get(EVENTS_BASE_PATH).set(authHeader()).expect(200);

        const body = response.body as WrappedResponse<EventResponseBody[]>;
        expect(body.data).toEqual([expectedEventResponse(events[0], COVER_URL), expectedEventResponse(events[1])]);
        // The caller lookup for the ability, the list itself, and one report check for all covers.
        expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
        expect(prisma.event.findMany).toHaveBeenCalledTimes(1);
        expect(prisma.report.findMany).toHaveBeenCalledTimes(1);
        expect(prisma.event.findUnique).not.toHaveBeenCalled();
        expect(s3Service.getPresignedDownloadUrl).toHaveBeenCalledTimes(1);
      });

      it("hides the cover from a member who reported the event", async () => {
        const event = buildEvent({ coverS3Key: COVER_S3_KEY });
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(event, [buildParticipantAccess()]));
        prisma.report.findMany.mockResolvedValue([{ eventId: TEST_EVENT_ID, reporterId: TEST_USER_ID }] as never);

        const response = await request(httpServer)
          .get(`${EVENTS_BASE_PATH}/${TEST_EVENT_ID}`)
          .set(authHeader())
          .expect(200);

        const body = response.body as WrappedResponse<EventResponseBody>;
        expect(body.data.coverUrl).toBeNull();
        expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
      });

      it("keeps showing it to an organizer after someone else's severe report", async () => {
        const event = buildEvent({ coverS3Key: COVER_S3_KEY });
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(event, [buildOrganizerAccess()]));
        prisma.report.findMany.mockResolvedValue([{ eventId: TEST_EVENT_ID, reporterId: TEST_OTHER_USER_ID }] as never);
        prisma.eventAccess.findMany.mockResolvedValue([{ eventId: TEST_EVENT_ID }] as never);

        const response = await request(httpServer)
          .get(`${EVENTS_BASE_PATH}/${TEST_EVENT_ID}`)
          .set(authHeader())
          .expect(200);

        const body = response.body as WrappedResponse<EventResponseBody>;
        expect(body.data.coverUrl).toBe(COVER_URL);
      });
    });

    describe("POST /events/:eventId/cover/upload-url", () => {
      const payload = { contentType: "image/jpeg", sizeBytes: 2048 };

      it("returns 201 with an upload id and a presigned URL under the event's own prefix", async () => {
        prisma.event.findUnique.mockResolvedValue(organizedEvent(null));

        const response = await request(httpServer).post(uploadUrlPath()).set(authHeader()).send(payload).expect(201);

        const body = response.body as WrappedResponse<{ uploadId: string; uploadUrl: string; expiresAt: string }>;
        expect(body.data).toEqual({
          uploadId: expect.any(String) as string,
          uploadUrl: COVER_UPLOAD_URL,
          expiresAt: expect.any(String) as string,
        });
        expect(body.meta.path).toBe(uploadUrlPath());
        expect(s3Service.getPresignedUploadUrl).toHaveBeenCalledWith(
          expect.objectContaining({
            key: buildImageS3Key(EVENT_COVER_S3_KEY_PREFIX, TEST_EVENT_ID, body.data.uploadId),
            contentType: "image/jpeg",
            contentLength: 2048,
          }),
        );
        expect(prisma.event.updateMany).not.toHaveBeenCalled();
      });

      it.each([
        ["an unsupported content type", { ...payload, contentType: "image/heic" }],
        ["an oversize image", { ...payload, sizeBytes: MAX_IMAGE_SIZE_BYTES + 1 }],
        ["a client-supplied key", { ...payload, key: "event-covers/another-event/x" }],
      ])("returns 400 for %s", async (_label, body) => {
        await request(httpServer).post(uploadUrlPath()).set(authHeader()).send(body).expect(400);

        expect(s3Service.getPresignedUploadUrl).not.toHaveBeenCalled();
      });

      it("returns 400 when eventId is not a valid UUID", async () => {
        await request(httpServer).post(uploadUrlPath("not-a-uuid")).set(authHeader()).send(payload).expect(400);
      });

      describe("authorization", () => {
        itAuthorizesLikeAnEventUpdate((headers) =>
          request(httpServer).post(uploadUrlPath()).set(headers).send(payload),
        );
      });
    });

    describe("PUT /events/:eventId/cover", () => {
      const payload = { uploadId: COVER_UPLOAD_ID };

      it("returns 200 with the event carrying the new coverUrl", async () => {
        const confirmed = buildEvent({ coverS3Key: COVER_S3_KEY });
        prisma.event.findUnique
          .mockResolvedValueOnce(organizedEvent(null))
          .mockResolvedValueOnce(eventWithCallerAccess(confirmed, [buildOrganizerAccess()]));
        prisma.event.updateMany.mockResolvedValue({ count: 1 });
        s3Service.headObject.mockResolvedValue(uploadedObject());

        const response = await request(httpServer).put(coverPath()).set(authHeader()).send(payload).expect(200);

        const body = response.body as WrappedResponse<EventResponseBody>;
        expect(body.data).toEqual(expectedEventResponse(confirmed, COVER_URL));
        expect(body.meta.path).toBe(coverPath());
        expect(s3Service.headObject).toHaveBeenCalledWith(COVER_S3_KEY);
        expect(prisma.event.updateMany).toHaveBeenCalledWith({
          where: { id: TEST_EVENT_ID, coverS3Key: null },
          data: { coverS3Key: COVER_S3_KEY, coverSha256: IMAGE_SHA256, coverUpdatedById: TEST_USER_ID },
        });
      });

      it("still lets an organizer change the cover while the event is under review", async () => {
        const underReviewAt = new Date("2026-09-20T12:00:00.000Z");
        const confirmed = buildEvent({ coverS3Key: COVER_S3_KEY, underReviewAt });
        prisma.event.findUnique
          .mockResolvedValueOnce({ ...organizedEvent(null), underReviewAt })
          .mockResolvedValueOnce(eventWithCallerAccess(confirmed, [buildOrganizerAccess()]));
        prisma.event.updateMany.mockResolvedValue({ count: 1 });
        s3Service.headObject.mockResolvedValue(uploadedObject());

        const response = await request(httpServer).put(coverPath()).set(authHeader()).send(payload).expect(200);

        const body = response.body as WrappedResponse<EventResponseBody>;
        expect(body.data.status).toBe("UNDER_REVIEW");
        expect(body.data.coverUrl).toBe(COVER_URL);
      });

      it("returns 404 when nothing was uploaded for that id", async () => {
        prisma.event.findUnique.mockResolvedValue(organizedEvent(null));
        s3Service.headObject.mockResolvedValue({ exists: false });

        const response = await request(httpServer).put(coverPath()).set(authHeader()).send(payload).expect(404);

        expect((response.body as ErrorResponse).message).toBe(
          resolveApiErrorMessage("IMAGE_UPLOAD_NOT_FOUND", { uploadId: COVER_UPLOAD_ID }),
        );
        expect(prisma.event.updateMany).not.toHaveBeenCalled();
      });

      it("returns 409 when another organizer changed the cover first", async () => {
        prisma.event.findUnique.mockResolvedValue(organizedEvent(null));
        prisma.event.updateMany.mockResolvedValue({ count: 0 });
        s3Service.headObject.mockResolvedValue(uploadedObject());

        const response = await request(httpServer).put(coverPath()).set(authHeader()).send(payload).expect(409);

        expectApiError(response.body, "COVER_CHANGED_CONCURRENTLY");
      });

      it("returns 422 and discards an object of a disallowed type", async () => {
        prisma.event.findUnique.mockResolvedValue(organizedEvent(null));
        s3Service.headObject.mockResolvedValue(uploadedObject("image/gif"));

        const response = await request(httpServer).put(coverPath()).set(authHeader()).send(payload).expect(422);

        expect((response.body as ErrorResponse).message).toBe(
          resolveApiErrorMessage("IMAGE_UPLOAD_REJECTED", { uploadId: COVER_UPLOAD_ID }),
        );
        expect(s3Service.deleteObject).toHaveBeenCalledWith(COVER_S3_KEY);
        expect(prisma.event.updateMany).not.toHaveBeenCalled();
      });

      it("returns 422 and discards the bytes of an image the platform removed", async () => {
        prisma.event.findUnique.mockResolvedValue(organizedEvent(null));
        s3Service.headObject.mockResolvedValue(uploadedObject());
        prisma.reportEvidence.findMany.mockResolvedValue([{ sha256: IMAGE_SHA256, reportId: "removal-1" }] as never);

        const response = await request(httpServer).put(coverPath()).set(authHeader()).send(payload).expect(422);

        expectApiError(response.body, "PHOTO_REJECTED_MATCHES_REMOVED_IMAGE");
        expect(s3Service.deleteObject).toHaveBeenCalledWith(COVER_S3_KEY);
        expect(prisma.event.updateMany).not.toHaveBeenCalled();
      });

      it.each([
        ["a non-UUID upload id", { uploadId: "../another-event" }],
        ["a client-supplied key", { uploadId: COVER_UPLOAD_ID, key: "event-covers/another-event/x" }],
        ["an empty body", {}],
      ])("returns 400 for %s", async (_label, body) => {
        await request(httpServer).put(coverPath()).set(authHeader()).send(body).expect(400);

        expect(s3Service.headObject).not.toHaveBeenCalled();
      });

      describe("authorization", () => {
        itAuthorizesLikeAnEventUpdate((headers) => request(httpServer).put(coverPath()).set(headers).send(payload));
      });
    });

    describe("DELETE /events/:eventId/cover", () => {
      it("returns 204 after clearing the column and deleting the object", async () => {
        prisma.event.findUnique.mockResolvedValue(organizedEvent(COVER_S3_KEY));
        prisma.event.updateMany.mockResolvedValue({ count: 1 });

        await request(httpServer).delete(coverPath()).set(authHeader()).expect(204);

        expect(s3Service.deleteObjects).toHaveBeenCalledWith([COVER_S3_KEY]);
        expect(prisma.event.updateMany).toHaveBeenCalledWith({
          where: { id: TEST_EVENT_ID, coverS3Key: COVER_S3_KEY },
          data: { coverS3Key: null, coverSha256: null, coverUpdatedById: null },
        });
      });

      it("returns 204 when there is no cover to remove", async () => {
        prisma.event.findUnique.mockResolvedValue(organizedEvent(null));

        await request(httpServer).delete(coverPath()).set(authHeader()).expect(204);

        expect(s3Service.deleteObjects).not.toHaveBeenCalled();
      });

      describe("authorization", () => {
        itAuthorizesLikeAnEventUpdate((headers) => request(httpServer).delete(coverPath()).set(headers));
      });
    });
  });

  describe("a creator who is no longer a member", () => {
    // buildEvent() is created by TEST_USER_ID; with no access row, the caller is
    // its creator after they left or an organizer removed them. `creatorId` is
    // attribution only (docs/account-deletion.md), so they read nothing.
    const formerCreatorEvent = () => eventWithCallerAccess(buildEvent({ creatorId: TEST_USER_ID }), []);

    it("leaves the event out of GET /events: the list reads memberships only", async () => {
      await request(httpServer).get(EVENTS_BASE_PATH).set(authHeader()).expect(200);

      const [listArgs] = prisma.event.findMany.mock.calls[0] as [{ where: unknown }];
      const where = JSON.stringify(listArgs.where);
      expect(where).not.toContain("creatorId");
      expect(where).toContain(JSON.stringify({ eventAccesses: { some: { userId: TEST_USER_ID } } }));
    });

    it("returns 403 on GET /events/:eventId, cover included", async () => {
      prisma.event.findUnique.mockResolvedValue(formerCreatorEvent());

      const response = await request(httpServer)
        .get(`${EVENTS_BASE_PATH}/${TEST_EVENT_ID}`)
        .set(authHeader())
        .expect(403);

      expectApiError(response.body as ErrorResponse, FORBIDDEN_CODE);
      expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
    });

    it("returns 403 on GET /events/:eventId/participants without loading the members", async () => {
      prisma.event.findUnique.mockResolvedValue(formerCreatorEvent());

      const response = await request(httpServer)
        .get(`${EVENTS_BASE_PATH}/${TEST_EVENT_ID}/participants`)
        .set(authHeader())
        .expect(403);

      expectApiError(response.body as ErrorResponse, FORBIDDEN_CODE);
      expect(prisma.eventAccess.findMany).not.toHaveBeenCalled();
      expect(s3Service.getPresignedDownloadUrl).not.toHaveBeenCalled();
    });

    it("lets a creator who is one of two organizers leave, and then refuses them the event", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      prisma.eventAccess.count.mockResolvedValue(1);
      prisma.eventAccess.delete.mockResolvedValue(buildOrganizerAccess());

      await request(httpServer).post(`${EVENTS_BASE_PATH}/${TEST_EVENT_ID}/leave`).set(authHeader()).expect(204);

      prisma.event.findUnique.mockResolvedValue(formerCreatorEvent());
      await request(httpServer).get(`${EVENTS_BASE_PATH}/${TEST_EVENT_ID}`).set(authHeader()).expect(403);
    });

    it("still refuses the creator leaving as the sole organizer", async () => {
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(buildEvent(), [buildOrganizerAccess()]));
      prisma.eventAccess.findUnique.mockResolvedValue(buildOrganizerAccess());
      prisma.eventAccess.count.mockResolvedValue(0);

      const response = await request(httpServer)
        .post(`${EVENTS_BASE_PATH}/${TEST_EVENT_ID}/leave`)
        .set(authHeader())
        .expect(422);

      expectApiError(response.body as ErrorResponse, "LAST_ORGANIZER", { eventId: TEST_EVENT_ID });
      expect(prisma.eventAccess.delete).not.toHaveBeenCalled();
    });

    it("lets a co-organizer remove the creator, who then reads nothing", async () => {
      prisma.event.findUnique.mockResolvedValue(
        eventWithCallerAccess(buildOtherUserEvent({ id: TEST_EVENT_ID, creatorId: TEST_USER_ID }), [
          buildOrganizerAccess({ userId: TEST_OTHER_USER_ID }),
        ]),
      );
      prisma.eventAccess.findUnique.mockResolvedValue(buildOrganizerAccess());
      prisma.eventAccess.count.mockResolvedValue(1);
      prisma.eventAccess.deleteMany.mockResolvedValue({ count: 1 });
      // No reports filed by the removed creator.
      prisma.report.updateMany.mockResolvedValue({ count: 0 });
      prisma.$queryRaw.mockResolvedValue([]);

      await request(httpServer)
        .delete(`${EVENTS_BASE_PATH}/${TEST_EVENT_ID}/participants/${TEST_USER_ID}`)
        .set(authHeader(TEST_OTHER_ACCESS_TOKEN))
        .expect(204);

      expect(prisma.eventBan.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: { eventId: TEST_EVENT_ID, userId: TEST_USER_ID, bannedById: TEST_OTHER_USER_ID },
        }),
      );

      prisma.event.findUnique.mockResolvedValue(formerCreatorEvent());
      await request(httpServer).get(`${EVENTS_BASE_PATH}/${TEST_EVENT_ID}`).set(authHeader()).expect(403);
      await request(httpServer).get(`${EVENTS_BASE_PATH}/${TEST_EVENT_ID}/participants`).set(authHeader()).expect(403);
    });
  });

  describe("authorization flows across endpoints", () => {
    it("allows a viewer to read an event and list participants but not update it", async () => {
      const event = buildEvent();
      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(event, [buildViewerAccess()]));
      prisma.eventAccess.findMany.mockResolvedValue([
        buildEventAccessWithUser(buildOrganizerAccess(), buildUserWithDetails()),
      ]);

      await request(httpServer).get(`${EVENTS_BASE_PATH}/${TEST_EVENT_ID}`).set(authHeader()).expect(200);
      await request(httpServer).get(`${EVENTS_BASE_PATH}/${TEST_EVENT_ID}/participants`).set(authHeader()).expect(200);

      prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(event, [buildViewerAccess()]));

      const response = await request(httpServer)
        .patch(`${EVENTS_BASE_PATH}/${TEST_EVENT_ID}`)
        .set(authHeader())
        .send(updateEventPayload())
        .expect(403);

      const body = response.body as ErrorResponse;
      expectApiError(body, "ORGANIZER_ONLY", { action: "update", subject: "Event" });
    });

    it("allows another user to join via invite and then read the event", async () => {
      const event = buildOtherUserEvent();
      prisma.user.findUnique.mockResolvedValue(buildOtherUserWithDetails());
      prisma.eventInvite.findUnique.mockResolvedValue(
        buildEventInvite({ eventId: TEST_OTHER_EVENT_ID, token: TEST_OTHER_INVITE_TOKEN }),
      );
      prisma.event.findUnique.mockResolvedValueOnce(event);
      prisma.$queryRaw.mockResolvedValue([{ suspendedAt: null, underReviewAt: null }]);
      const joined = buildParticipantAccess({ userId: TEST_OTHER_USER_ID, eventId: TEST_OTHER_EVENT_ID });
      mockCallerRole(joined);
      prisma.eventAccess.create.mockResolvedValue(joined);

      await request(httpServer)
        .post(`${EVENTS_BASE_PATH}/join`)
        .set(authHeader(TEST_OTHER_ACCESS_TOKEN))
        .send({ invitationUrl: TEST_OTHER_INVITE_TOKEN })
        .expect(201);

      prisma.event.findUnique.mockResolvedValue(
        eventWithCallerAccess(event, [
          buildParticipantAccess({ userId: TEST_OTHER_USER_ID, eventId: TEST_OTHER_EVENT_ID }),
        ]),
      );

      const response = await request(httpServer)
        .get(`${EVENTS_BASE_PATH}/${TEST_OTHER_EVENT_ID}`)
        .set(authHeader(TEST_OTHER_ACCESS_TOKEN))
        .expect(200);

      const body = response.body as WrappedResponse<EventResponseBody>;
      expect(body.data.id).toBe(TEST_OTHER_EVENT_ID);
    });

    it.each([AccessLevel.ORGANIZER, AccessLevel.PARTICIPANT])(
      "sends an %s no invite link once the event has closed, on GET /events/:eventId and GET /events",
      async (accessLevel) => {
        const closed = buildOtherUserEvent({ galleryClosesAt: new Date(Date.now() - 60_000) });
        const access = buildParticipantAccess({ eventId: TEST_OTHER_EVENT_ID, accessLevel });
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(closed, [access]));
        mockCallerRole(access);

        const single = await request(httpServer)
          .get(`${EVENTS_BASE_PATH}/${TEST_OTHER_EVENT_ID}`)
          .set(authHeader())
          .expect(200);

        prisma.event.findMany.mockResolvedValueOnce([closed]);
        mockMemberRoles({ [TEST_OTHER_EVENT_ID]: accessLevel });

        const list = await request(httpServer).get(EVENTS_BASE_PATH).set(authHeader()).expect(200);

        const withoutLinks = { accessLevel, galleryState: "CLOSED", invitationUrl: null, invites: [] };
        expect((single.body as WrappedResponse<EventResponseBody>).data).toMatchObject(withoutLinks);
        expect((list.body as WrappedResponse<EventResponseBody[]>).data).toEqual([
          expect.objectContaining(withoutLinks),
        ]);
      },
    );

    describe("a viewer and the participant link", () => {
      const event = buildOtherUserEvent();
      const viewerAccess = buildViewerAccess({ eventId: TEST_OTHER_EVENT_ID });

      it("returns invitationUrl null to a viewer on GET /events/:eventId and GET /events", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(event, [viewerAccess]));
        mockCallerRole(viewerAccess);

        const single = await request(httpServer)
          .get(`${EVENTS_BASE_PATH}/${TEST_OTHER_EVENT_ID}`)
          .set(authHeader())
          .expect(200);

        prisma.event.findMany.mockResolvedValueOnce([event]);
        mockMemberRoles({ [TEST_OTHER_EVENT_ID]: AccessLevel.VIEWER });

        const list = await request(httpServer).get(EVENTS_BASE_PATH).set(authHeader()).expect(200);

        const singleBody = single.body as WrappedResponse<EventResponseBody>;
        const listBody = list.body as WrappedResponse<EventResponseBody[]>;
        expect(singleBody.data.accessLevel).toBe(AccessLevel.VIEWER);
        expect(listBody.data.map((listed) => listed.accessLevel)).toEqual([AccessLevel.VIEWER]);
        expect({ single: singleBody.data.invitationUrl, list: listBody.data[0].invitationUrl }).toEqual({
          single: null,
          list: null,
        });
      });

      it("a viewer who leaves cannot rejoin as a participant with a link read from their event response", async () => {
        prisma.event.findUnique.mockResolvedValue(eventWithCallerAccess(event, [viewerAccess]));
        mockCallerRole(viewerAccess);

        const read = await request(httpServer)
          .get(`${EVENTS_BASE_PATH}/${TEST_OTHER_EVENT_ID}`)
          .set(authHeader())
          .expect(200);
        const linkFromResponse = (read.body as WrappedResponse<EventResponseBody>).data.invitationUrl;

        prisma.eventAccess.delete.mockResolvedValue(viewerAccess);
        await request(httpServer)
          .post(`${EVENTS_BASE_PATH}/${TEST_OTHER_EVENT_ID}/leave`)
          .set(authHeader())
          .expect(204);

        // After leaving: no membership, no ban, and each link token leads to its own invite.
        const invites = [
          buildEventInvite({ eventId: TEST_OTHER_EVENT_ID, token: TEST_OTHER_INVITE_TOKEN }),
          buildViewerEventInvite({ eventId: TEST_OTHER_EVENT_ID }),
        ];
        prisma.eventInvite.findUnique.mockImplementation(((args: { where: { token: string } }) =>
          Promise.resolve(invites.find((invite) => invite.token === args.where.token) ?? null)) as never);
        prisma.event.findUnique.mockResolvedValue(event);
        mockCallerRole(buildParticipantAccess({ eventId: TEST_OTHER_EVENT_ID }));
        prisma.eventAccess.create.mockResolvedValue(buildParticipantAccess({ eventId: TEST_OTHER_EVENT_ID }));

        await request(httpServer)
          .post(`${EVENTS_BASE_PATH}/join`)
          .set(authHeader())
          .send({ invitationUrl: linkFromResponse });

        expect(prisma.eventAccess.create).not.toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ accessLevel: AccessLevel.PARTICIPANT }) as unknown,
          }),
        );
      });
    });
  });
});
