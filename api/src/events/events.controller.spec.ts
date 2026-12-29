import { HttpStatus, RequestMethod } from "@nestjs/common";
import { HTTP_CODE_METADATA, METHOD_METADATA } from "@nestjs/common/constants";
import { AccessLevel, Event, EventInvite, PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import type { AuthenticatedUser } from "src/auth/auth.types";
import { AbilityFactory } from "src/casl/ability.factory";
import { ImageUploadService } from "src/images/image-upload.service";
import { PhotoVisibilityService } from "src/moderation/photo-visibility.service";
import { PhotoPurgeService } from "src/photos/photo-purge.service";
import { EventLimits, EventPlanService, EventUsage } from "src/plans/event-plan.service";
import { PrismaService } from "src/prisma/prisma.service";
import { EventCoverService } from "./event-cover.service";
import { EventsController } from "./events.controller";
import { EventsService } from "./events.service";
import { GalleryClosingReminderService } from "src/photos/gallery-closing-reminder.service";
import { GalleryOpenNotifyService } from "./gallery-open-notify.service";

type Handler = keyof EventsController;

/** Where `@ApiResponse` keeps its statuses. Nest's Swagger package no longer exports the constant. */
const API_RESPONSE_METADATA = "swagger/apiResponse";

/** The status Nest answers with: an explicit `@HttpCode`, else 201 for POST and 200 for the rest. */
const runtimeStatusOf = (handler: Handler): number => {
  const fn = EventsController.prototype[handler] as (...args: unknown[]) => unknown;
  const explicit = Reflect.getMetadata(HTTP_CODE_METADATA, fn) as number | undefined;
  if (explicit !== undefined) return explicit;
  const method = Reflect.getMetadata(METHOD_METADATA, fn) as RequestMethod;
  return method === RequestMethod.POST ? HttpStatus.CREATED : HttpStatus.OK;
};

/** The success statuses OpenAPI lists for a handler, as numbers. */
const documentedStatusesOf = (handler: Handler): number[] => {
  const fn = EventsController.prototype[handler] as (...args: unknown[]) => unknown;
  const responses = (Reflect.getMetadata(API_RESPONSE_METADATA, fn) ?? {}) as Record<string, unknown>;
  return Object.keys(responses).map(Number);
};

describe("EventsController", () => {
  describe("documented status", () => {
    it("documents 201 for join and both invite regenerations, the status they answer", () => {
      const handlers: Handler[] = ["join", "regenerateInvitationUrl", "regenerateInvite"];

      for (const handler of handlers) {
        expect({ handler, runtime: runtimeStatusOf(handler) }).toEqual({ handler, runtime: HttpStatus.CREATED });
        expect({ handler, documented: documentedStatusesOf(handler) }).toEqual({
          handler,
          documented: [HttpStatus.CREATED],
        });
      }
    });
  });

  describe("event response assembly", () => {
    const callerId = "11111111-1111-4111-8111-111111111111";
    const caller = { id: callerId } as AuthenticatedUser;
    const now = new Date("2026-10-01T12:00:00.000Z");

    const buildEvent = (id: string, overrides: Partial<Event> = {}): Event => ({
      id,
      title: `Event ${id.slice(0, 4)}`,
      description: null,
      date: new Date("2026-09-30T00:00:00.000Z"),
      timezone: "UTC",
      creatorId: callerId,
      invitationUrl: `token-${id}`,
      coverS3Key: null,
      coverSha256: null,
      coverUpdatedById: null,
      underReviewAt: null,
      suspendedAt: null,
      planId: "f0000000-0000-4000-8000-000000000001",
      bonusStorageBytes: 0n,
      galleryWindowDays: 14,
      galleryOpensAt: new Date("2026-09-30T00:00:00.000Z"),
      galleryClosesAt: new Date("2026-10-14T00:00:00.000Z"),
      galleryClosedAt: null,
      galleryEmptiedAt: null,
      deactivatedAt: null,
      deactivatedById: null,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    });

    // The caller organizes two open events and takes part in a third.
    const hostedA = buildEvent("aaaaaaaa-0000-4000-8000-000000000001");
    const hostedB = buildEvent("bbbbbbbb-0000-4000-8000-000000000002");
    const joined = buildEvent("cccccccc-0000-4000-8000-000000000003", { creatorId: "someone-else" });
    const events = [hostedA, hostedB, joined];
    const roles = new Map<string, AccessLevel>([
      [hostedA.id, AccessLevel.ORGANIZER],
      [hostedB.id, AccessLevel.ORGANIZER],
      [joined.id, AccessLevel.PARTICIPANT],
    ]);

    const inviteFor = (event: Event, accessLevel: AccessLevel): EventInvite => ({
      id: `${event.id.slice(0, 8)}-${accessLevel}`,
      eventId: event.id,
      accessLevel,
      token: `${accessLevel.toLowerCase()}-${event.id}`,
      createdAt: now,
      updatedAt: now,
    });
    const invites = events.flatMap((event) => [
      inviteFor(event, AccessLevel.PARTICIPANT),
      inviteFor(event, AccessLevel.VIEWER),
    ]);

    const limits: EventLimits = {
      plan: "FREE",
      memberLimit: 30,
      storageLimitBytes: 3n * 1024n ** 3n,
      galleryWindowOptions: [3, 7, 14, 30],
    };
    const usage: EventUsage = { members: 1, storageBytes: 0n };

    let prisma: DeepMockProxy<PrismaClient>;
    let eventsService: EventsService;
    let eventCoverService: { getCoverUrls: jest.Mock };
    let eventPlanService: { limitsForEvents: jest.Mock; usageFor: jest.Mock };
    let photoVisibilityService: { countVisibleTo: jest.Mock };
    let controller: EventsController;

    beforeEach(() => {
      // The galleries are open on this day; the gallery state reads the clock.
      jest.useFakeTimers({ now });
      prisma = mockDeep<PrismaClient>();
      eventCoverService = {
        getCoverUrls: jest.fn().mockResolvedValue(new Map(events.map((event) => [event.id, null]))),
      };
      eventPlanService = {
        limitsForEvents: jest.fn().mockResolvedValue(new Map(events.map((event) => [event.id, limits]))),
        usageFor: jest.fn().mockResolvedValue(new Map(events.map((event) => [event.id, usage]))),
      };
      photoVisibilityService = {
        countVisibleTo: jest.fn().mockResolvedValue(new Map(events.map((event) => [event.id, 2]))),
      };
      const logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };

      // A real EventsService on a mocked database, so the test counts queries,
      // not calls to one service method or another.
      eventsService = new EventsService(
        prisma as unknown as PrismaService,
        {} as AbilityFactory,
        {} as PhotoPurgeService,
        {} as ImageUploadService,
        eventPlanService as unknown as EventPlanService,
        photoVisibilityService as unknown as PhotoVisibilityService,
        {} as GalleryOpenNotifyService,
        {} as GalleryClosingReminderService,
        logger as unknown as PinoLogger,
      );
      jest.spyOn(eventsService, "findAllForUser").mockResolvedValue(events);

      // Each membership read answers from `roles`, one event or many.
      prisma.eventAccess.findMany.mockImplementation(((args: { where: { eventId: { in: string[] } } }) =>
        Promise.resolve(
          args.where.eventId.in.map((eventId) => ({ eventId, accessLevel: roles.get(eventId)! })),
        )) as never);
      // Each invite read answers from `invites`, filtered by one event id or a list.
      prisma.eventInvite.findMany.mockImplementation(((args: { where: { eventId: string | { in: string[] } } }) => {
        const wanted = typeof args.where.eventId === "string" ? [args.where.eventId] : args.where.eventId.in;
        return Promise.resolve(invites.filter((invite) => wanted.includes(invite.eventId)));
      }) as never);

      controller = new EventsController(
        eventsService,
        eventCoverService as unknown as EventCoverService,
        eventPlanService as unknown as EventPlanService,
        photoVisibilityService as unknown as PhotoVisibilityService,
      );
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it("reads covers, limits, usage, photo counts and roles once for the whole event list", async () => {
      const response = await controller.findAll(caller);

      expect(eventCoverService.getCoverUrls).toHaveBeenCalledTimes(1);
      expect(eventCoverService.getCoverUrls).toHaveBeenCalledWith(events, callerId);
      expect(eventPlanService.limitsForEvents).toHaveBeenCalledTimes(1);
      expect(eventPlanService.limitsForEvents).toHaveBeenCalledWith(events);
      expect(eventPlanService.usageFor).toHaveBeenCalledTimes(1);
      expect(eventPlanService.usageFor).toHaveBeenCalledWith(events.map((event) => event.id));
      expect(photoVisibilityService.countVisibleTo).toHaveBeenCalledTimes(1);
      // With what the list has loaded, so the count reads no event or membership again.
      expect(photoVisibilityService.countVisibleTo).toHaveBeenCalledWith(
        callerId,
        events.map((event) => ({
          ...event,
          eventAccesses: [{ accessLevel: roles.get(event.id) }],
          _count: { eventAccesses: 1 },
        })),
      );
      expect(prisma.eventAccess.findMany).toHaveBeenCalledTimes(1);
      expect(response.map((event) => [event.id, event.accessLevel, event.photoCount])).toEqual([
        [hostedA.id, AccessLevel.ORGANIZER, 2],
        [hostedB.id, AccessLevel.ORGANIZER, 2],
        [joined.id, AccessLevel.PARTICIPANT, 2],
      ]);
    });

    it("reads the invites for the whole event list in one query", async () => {
      const response = await controller.findAll(caller);

      expect(response.map((event) => [event.id, event.invites.map((invite) => invite.accessLevel)])).toEqual([
        [hostedA.id, [AccessLevel.PARTICIPANT, AccessLevel.VIEWER]],
        [hostedB.id, [AccessLevel.PARTICIPANT, AccessLevel.VIEWER]],
        [joined.id, []],
      ]);
      expect(prisma.eventInvite.findMany).toHaveBeenCalledTimes(1);
    });

    it("answers one event as the list does, with the same number of reads", async () => {
      const [first] = await controller.findAll(caller);
      const listReads = prisma.eventAccess.findMany.mock.calls.length + prisma.eventInvite.findMany.mock.calls.length;
      jest.spyOn(eventsService, "findOne").mockResolvedValue(hostedA);

      await expect(controller.findOne(caller, hostedA.id)).resolves.toEqual(first);

      const reads = prisma.eventAccess.findMany.mock.calls.length + prisma.eventInvite.findMany.mock.calls.length;
      expect(reads - listReads).toBe(listReads);
      expect(prisma.eventAccess.findUnique).not.toHaveBeenCalled();
    });

    describe("when the caller leaves an event while it is being read", () => {
      beforeEach(() => {
        prisma.eventAccess.findMany.mockResolvedValue([
          { eventId: hostedA.id, accessLevel: AccessLevel.ORGANIZER },
        ] as never);
      });

      it("leaves it out of the list", async () => {
        const response = await controller.findAll(caller);

        expect(response.map((event) => event.id)).toEqual([hostedA.id]);
      });

      it("refuses the single read with NOT_A_MEMBER", async () => {
        jest.spyOn(eventsService, "findOne").mockResolvedValue(joined);

        await expect(controller.findOne(caller, joined.id)).rejects.toMatchObject({ code: "NOT_A_MEMBER" });
      });
    });
  });
});
