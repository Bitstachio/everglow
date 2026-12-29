import { AccessLevel, Event, EventAccess, EventInvite } from "generated/prisma/client";
import { CreateEventDto } from "src/events/dto/create-event.dto";
import { EventInviteResponseDto } from "src/events/dto/event-invite-response.dto";
import { UpdateEventDto } from "src/events/dto/update-event.dto";
import { buildInvitationUrl } from "src/events/events.invitation";
import { EventAccessWithUser } from "src/events/events.types";
import { calendarDateOf } from "src/plans/gallery-schedule";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import { UserWithDetails } from "src/users/users.types";
import { TEST_NOW, TEST_USER_ID, buildUserWithDetails } from "./users.fixtures";
import { TEST_OTHER_USER_ID, TEST_TARGET_USER_ID } from "./auth.fixtures";
import { TEST_FREE_PLAN_ID } from "./plans.fixtures";

export const TEST_EVENT_ID = "66666666-6666-6666-6666-666666666666";
export const TEST_OTHER_EVENT_ID = "77777777-7777-7777-7777-777777777777";
export const TEST_INVITE_TOKEN = "0b9f6c1e-7f5a-4c1d-9d0e-3a4b5c6d7e8f";
export const TEST_OTHER_INVITE_TOKEN = "5d2e8a47-31c6-4b9f-8e70-6f1a2b3c4d5e";
export const TEST_VIEWER_INVITE_TOKEN = "9a7c3f12-64be-4d08-a5f3-7e8d9c0b1a2f";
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
  coverSha256: null,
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
  coverSha256: null,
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
      avatarSha256: null,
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
      avatarSha256: null,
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
  limits: { members: 30, storageBytes: "3221225472" },
  usage: { members: 0, storageBytes: "0" },
  photoCount: 0,
  createdAt: event.createdAt.toISOString(),
  updatedAt: event.updatedAt.toISOString(),
});

/** An event the platform suspended: read-only for its organizers. */
export const buildSuspendedEvent = (overrides: Partial<Event> = {}): Event =>
  buildEvent({ suspendedAt: new Date("2026-06-01T09:00:00.000Z"), ...overrides });

const EVENTS_PATH = `/${API_GLOBAL_PREFIX}/events`;

/** One events route, for the checks every route shares. */
export type EventRoute = {
  label: string;
  method: "get" | "post" | "patch" | "put" | "delete";
  /** Routes without an `:eventId` or a user id ignore the argument. */
  path: (eventId: string, userId: string) => string;
  /** A body that passes validation, so a refusal comes from the check under test. */
  body?: object;
  /** Goes through the organizer gate that refuses a suspended event with 403 EVENT_SUSPENDED. */
  organizerChange: boolean;
};

export const EVENT_ROUTES: EventRoute[] = [
  {
    label: "POST /events",
    method: "post",
    path: () => EVENTS_PATH,
    body: createEventPayload(),
    organizerChange: false,
  },
  { label: "GET /events", method: "get", path: () => EVENTS_PATH, organizerChange: false },
  {
    label: "POST /events/join",
    method: "post",
    path: () => `${EVENTS_PATH}/join`,
    body: { invitationUrl: TEST_INVITE_TOKEN },
    organizerChange: false,
  },
  {
    label: "GET /events/invites/:token/preview",
    method: "get",
    path: () => `${EVENTS_PATH}/invites/${TEST_INVITE_TOKEN}/preview`,
    organizerChange: false,
  },
  {
    label: "GET /events/:eventId",
    method: "get",
    path: (eventId) => `${EVENTS_PATH}/${eventId}`,
    organizerChange: false,
  },
  {
    label: "PATCH /events/:eventId",
    method: "patch",
    path: (eventId) => `${EVENTS_PATH}/${eventId}`,
    body: updateEventPayload(),
    organizerChange: true,
  },
  // Closing a suspended event is allowed: it frees the host's place.
  {
    label: "POST /events/:eventId/deactivate",
    method: "post",
    path: (eventId) => `${EVENTS_PATH}/${eventId}/deactivate`,
    organizerChange: false,
  },
  // Delete loads the event itself, not through the organizer gate, and does not refuse a suspended event today.
  // `events.service.spec.ts` pins that as a known bug (AE-8, it.failing).
  {
    label: "DELETE /events/:eventId",
    method: "delete",
    path: (eventId) => `${EVENTS_PATH}/${eventId}`,
    organizerChange: false,
  },
  {
    label: "POST /events/:eventId/leave",
    method: "post",
    path: (eventId) => `${EVENTS_PATH}/${eventId}/leave`,
    organizerChange: false,
  },
  {
    label: "GET /events/:eventId/participants",
    method: "get",
    path: (eventId) => `${EVENTS_PATH}/${eventId}/participants`,
    organizerChange: false,
  },
  {
    label: "PUT /events/:eventId/participants/:targetUserId/access",
    method: "put",
    path: (eventId, userId) => `${EVENTS_PATH}/${eventId}/participants/${userId}/access`,
    body: { accessLevel: AccessLevel.VIEWER },
    organizerChange: true,
  },
  {
    label: "DELETE /events/:eventId/participants/:targetUserId",
    method: "delete",
    path: (eventId, userId) => `${EVENTS_PATH}/${eventId}/participants/${userId}`,
    organizerChange: true,
  },
  // Reading the bans is allowed on a suspended event.
  {
    label: "GET /events/:eventId/bans",
    method: "get",
    path: (eventId) => `${EVENTS_PATH}/${eventId}/bans`,
    organizerChange: false,
  },
  {
    label: "DELETE /events/:eventId/bans/:userId",
    method: "delete",
    path: (eventId, userId) => `${EVENTS_PATH}/${eventId}/bans/${userId}`,
    organizerChange: true,
  },
  {
    label: "POST /events/:eventId/regenerate-url",
    method: "post",
    path: (eventId) => `${EVENTS_PATH}/${eventId}/regenerate-url`,
    organizerChange: true,
  },
  {
    label: "POST /events/:eventId/invites/:accessLevel/regenerate",
    method: "post",
    path: (eventId) => `${EVENTS_PATH}/${eventId}/invites/${AccessLevel.VIEWER}/regenerate`,
    organizerChange: true,
  },
  {
    label: "POST /events/:eventId/cover/upload-url",
    method: "post",
    path: (eventId) => `${EVENTS_PATH}/${eventId}/cover/upload-url`,
    body: { contentType: "image/jpeg", sizeBytes: 2048 },
    organizerChange: true,
  },
  {
    label: "PUT /events/:eventId/cover",
    method: "put",
    path: (eventId) => `${EVENTS_PATH}/${eventId}/cover`,
    body: { uploadId: "9f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f" },
    organizerChange: true,
  },
  {
    label: "DELETE /events/:eventId/cover",
    method: "delete",
    path: (eventId) => `${EVENTS_PATH}/${eventId}/cover`,
    organizerChange: true,
  },
];
