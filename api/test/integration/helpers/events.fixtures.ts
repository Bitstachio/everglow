import { AccessLevel, Event, EventAccess, EventInvite } from "generated/prisma/client";
import { CreateEventDto } from "src/events/dto/create-event.dto";
import { EventInviteResponseDto } from "src/events/dto/event-invite-response.dto";
import { UpdateEventDto } from "src/events/dto/update-event.dto";
import { buildInvitationUrl } from "src/events/events.invitation";
import { EventAccessWithUser } from "src/events/events.types";
import { calendarDateOf } from "src/plans/gallery-schedule";
import { UserWithDetails } from "src/users/users.types";
import { TEST_NOW, TEST_USER_ID, buildUserWithDetails } from "./users.fixtures";
import { TEST_OTHER_USER_ID, TEST_TARGET_USER_ID } from "./auth.fixtures";
import { TEST_FREE_PLAN_ID } from "./plans.fixtures";

export const TEST_EVENT_ID = "66666666-6666-6666-6666-666666666666";
export const TEST_OTHER_EVENT_ID = "77777777-7777-7777-7777-777777777777";
export const TEST_INVITE_TOKEN = "invite-created";
export const TEST_OTHER_INVITE_TOKEN = "invite-access";
export const TEST_VIEWER_INVITE_TOKEN = "invite-viewer";
export const TEST_EVENT_INVITE_ID = "d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1";
export const TEST_VIEWER_INVITE_ID = "d2d2d2d2-d2d2-d2d2-d2d2-d2d2d2d2d2d2";

export const createEventPayload = (overrides: Partial<CreateEventDto> = {}): CreateEventDto => ({
  title: "Summer BBQ",
  date: "2026-08-15",
  timezone: "UTC",
  ...overrides,
});

export const createEventPayloadWithDescription = (): CreateEventDto => ({
  ...createEventPayload(),
  description: "Bring a dish",
});

export const updateEventPayload = (overrides: Partial<UpdateEventDto> = {}): UpdateEventDto => ({
  title: "Updated Title",
  ...overrides,
});

export const buildEvent = (overrides: Partial<Event> = {}): Event => ({
  id: TEST_EVENT_ID,
  title: "Summer BBQ",
  description: null,
  date: new Date("2026-08-15T00:00:00.000Z"),
  timezone: "UTC",
  creatorId: TEST_USER_ID,
  invitationUrl: TEST_INVITE_TOKEN,
  coverS3Key: null,
  coverUpdatedById: null,
  underReviewAt: null,
  suspendedAt: null,
  planId: TEST_FREE_PLAN_ID,
  bonusStorageBytes: 0n,
  galleryWindowDays: null,
  galleryOpensAt: new Date("2026-08-15T00:00:00.000Z"),
  galleryClosesAt: null,
  galleryClosedAt: null,
  galleryEmptiedAt: null,
  deactivatedAt: null,
  deactivatedById: null,
  createdAt: TEST_NOW,
  updatedAt: TEST_NOW,
  ...overrides,
});

export const buildOtherUserEvent = (overrides: Partial<Event> = {}): Event => ({
  id: TEST_OTHER_EVENT_ID,
  title: "Other User Event",
  description: null,
  date: new Date("2026-09-01T00:00:00.000Z"),
  timezone: "UTC",
  creatorId: TEST_OTHER_USER_ID,
  invitationUrl: TEST_OTHER_INVITE_TOKEN,
  coverS3Key: null,
  coverUpdatedById: null,
  underReviewAt: null,
  suspendedAt: null,
  planId: TEST_FREE_PLAN_ID,
  bonusStorageBytes: 0n,
  galleryWindowDays: null,
  galleryOpensAt: new Date("2026-09-01T00:00:00.000Z"),
  galleryClosesAt: null,
  galleryClosedAt: null,
  galleryEmptiedAt: null,
  deactivatedAt: null,
  deactivatedById: null,
  createdAt: TEST_NOW,
  updatedAt: TEST_NOW,
  ...overrides,
});

export const buildOrganizerAccess = (overrides: Partial<EventAccess> = {}): EventAccess => ({
  id: "88888888-8888-8888-8888-888888888888",
  userId: TEST_USER_ID,
  eventId: TEST_EVENT_ID,
  accessLevel: AccessLevel.ORGANIZER,
  createdAt: TEST_NOW,
  updatedAt: TEST_NOW,
  ...overrides,
});

export const buildParticipantAccess = (overrides: Partial<EventAccess> = {}): EventAccess => ({
  ...buildOrganizerAccess(),
  id: "99999999-9999-9999-9999-999999999999",
  accessLevel: AccessLevel.PARTICIPANT,
  ...overrides,
});

export const buildViewerAccess = (overrides: Partial<EventAccess> = {}): EventAccess => ({
  ...buildOrganizerAccess(),
  id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  accessLevel: AccessLevel.VIEWER,
  ...overrides,
});

export const buildEventInvite = (overrides: Partial<EventInvite> = {}): EventInvite => ({
  id: TEST_EVENT_INVITE_ID,
  eventId: TEST_EVENT_ID,
  token: TEST_INVITE_TOKEN,
  accessLevel: AccessLevel.PARTICIPANT,
  createdAt: TEST_NOW,
  updatedAt: TEST_NOW,
  ...overrides,
});

export const buildViewerEventInvite = (overrides: Partial<EventInvite> = {}): EventInvite =>
  buildEventInvite({
    id: TEST_VIEWER_INVITE_ID,
    token: TEST_VIEWER_INVITE_TOKEN,
    accessLevel: AccessLevel.VIEWER,
    ...overrides,
  });

export const buildTargetParticipantAccess = (overrides: Partial<EventAccess> = {}): EventAccess => ({
  id: "10101010-1010-1010-1010-101010101010",
  userId: TEST_TARGET_USER_ID,
  eventId: TEST_EVENT_ID,
  accessLevel: AccessLevel.PARTICIPANT,
  createdAt: TEST_NOW,
  updatedAt: TEST_NOW,
  ...overrides,
});

/** `blockedByCaller` mirrors what the include returns: the caller's block on that user, if any. */
export const buildEventAccessWithUser = (
  access: EventAccess,
  user: UserWithDetails,
  { blockedByCaller = false }: { blockedByCaller?: boolean } = {},
): EventAccessWithUser => ({
  ...access,
  user: { ...user, blocksReceived: blockedByCaller ? [{ id: "b10cb10c-b10c-4b10-8b10-b10cb10cb10c" }] : [] },
});

export const eventWithCallerAccess = (event: Event, access: EventAccess[]) => ({
  ...event,
  eventAccesses: access,
  // What photo visibility reads for the hide threshold (eventForPhotoVisibilityInclude).
  _count: { eventAccesses: Math.max(access.length, 1) },
});

export const buildOtherUserWithDetails = (overrides: Partial<UserWithDetails> = {}): UserWithDetails =>
  buildUserWithDetails({
    id: TEST_OTHER_USER_ID,
    providerSub: "auth0|e2e-other-user",
    details: {
      id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
      userId: TEST_OTHER_USER_ID,
      username: "other",
      name: "Other User",
      avatarS3Key: null,
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    },
    ...overrides,
  });

export const buildTargetUserWithDetails = (overrides: Partial<UserWithDetails> = {}): UserWithDetails =>
  buildUserWithDetails({
    id: TEST_TARGET_USER_ID,
    providerSub: "auth0|e2e-target-user",
    details: {
      id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
      userId: TEST_TARGET_USER_ID,
      username: "target",
      name: "Target User",
      avatarS3Key: null,
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    },
    ...overrides,
  });

export const expectedEventResponse = (
  event: Event,
  coverUrl: string | null = null,
  invites: EventInviteResponseDto[] = [],
  accessLevel: AccessLevel = AccessLevel.ORGANIZER,
) => ({
  id: event.id,
  title: event.title,
  description: event.description,
  date: calendarDateOf(event.date),
  timezone: event.timezone,
  creatorId: event.creatorId,
  accessLevel,
  invitationUrl: accessLevel === AccessLevel.VIEWER ? null : buildInvitationUrl(event.invitationUrl),
  invites,
  coverUrl,
  status: event.underReviewAt ? "UNDER_REVIEW" : "ACTIVE",
  plan: "FREE",
  galleryState: "OPEN",
  galleryOpensAt: event.galleryOpensAt.toISOString(),
  galleryClosesAt: event.galleryClosesAt?.toISOString() ?? null,
  galleryWindowDays: event.galleryWindowDays,
  galleryWindowOptions: [3, 7, 14, 30],
  deactivatedAt: event.deactivatedAt?.toISOString() ?? null,
  deactivatedById: event.deactivatedById,
  limits: { members: 30, storageBytes: "3221225472" },
  usage: { members: 0, storageBytes: "0" },
  photoCount: 0,
  createdAt: event.createdAt.toISOString(),
  updatedAt: event.updatedAt.toISOString(),
});
