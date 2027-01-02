import { AccessLevel, Event } from "generated/prisma/client";
import { INVITE_PREVIEW_STATES } from "../events.constants";
import { EVENT_INVITATION_BASE_URL } from "../events.invitation";
import { EventBanWithUser, EventParticipant, InvitePreview } from "../events.types";
import { EventMapper } from "./event.mapper";

describe("EventMapper", () => {
  const now = new Date("2026-06-10T12:00:00.000Z");
  const inviteToken = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

  const event: Event = {
    id: "66666666-6666-6666-6666-666666666666",
    title: "Summer BBQ",
    description: "Bring a dish",
    date: new Date("2026-09-15T00:00:00.000Z"),
    timezone: "UTC",
    creatorId: "11111111-1111-1111-1111-111111111111",
    invitationUrl: inviteToken,
    coverS3Key: null,
    coverSha256: null,
    coverUpdatedById: null,
    underReviewAt: null,
    suspendedAt: null,
    planId: "f0000000-0000-4000-8000-000000000001",
    bonusStorageBytes: 0n,
    galleryWindowDays: null,
    galleryOpensAt: new Date("2026-09-15T00:00:00.000Z"),
    galleryClosesAt: null,
    galleryClosedAt: null,
    galleryEmptiedAt: null,
    deactivatedAt: null,
    deactivatedById: null,
    createdAt: now,
    updatedAt: now,
  };

  const participant: EventParticipant = {
    userId: "44444444-4444-4444-4444-444444444444",
    username: "target.user",
    name: "Target User",
    accessLevel: AccessLevel.PARTICIPANT,
    avatarUrl: "https://s3.example/avatar?sig=1",
    isBlockedByCaller: true,
    photoCount: 31,
  };

  describe("toResponseDto", () => {
    const coverUrl = "https://s3.example/cover?sig=1";
    const usage = { members: 4, storageBytes: 1288490188n };
    const galleryWindowOptions = [3, 7, 14, 30];
    const limits = { plan: "FREE" as const, memberLimit: 30, storageLimitBytes: 3221225472n, galleryWindowOptions };

    it("maps event fields, composes the shareable invitation URL, and carries the presigned cover URL", () => {
      const result = EventMapper.toResponseDto(event, coverUrl, limits, usage, 148, AccessLevel.ORGANIZER);

      expect(result).toEqual({
        id: event.id,
        title: event.title,
        description: event.description,
        date: "2026-09-15",
        timezone: "UTC",
        creatorId: event.creatorId,
        accessLevel: AccessLevel.ORGANIZER,
        invitationUrl: `${EVENT_INVITATION_BASE_URL}?code=${inviteToken}`,
        invites: [],
        coverUrl,
        status: "ACTIVE",
        plan: "FREE",
        galleryState: "OPEN",
        galleryOpensAt: event.galleryOpensAt,
        galleryClosesAt: null,
        galleryWindowDays: null,
        galleryWindowOptions: [3, 7, 14, 30],
        deactivatedAt: null,
        limits: { members: 30, storageBytes: "3221225472" },
        usage: { members: 4, storageBytes: "1288490188" },
        photoCount: 148,
        createdAt: event.createdAt,
        updatedAt: event.updatedAt,
      });
    });

    it("reports the limits it's given, which include storage added to this event", () => {
      const withBonus = { ...limits, storageLimitBytes: 8n * 1024n ** 3n };

      expect(EventMapper.toResponseDto(event, null, withBonus, usage, 0, AccessLevel.ORGANIZER).limits).toEqual({
        members: 30,
        storageBytes: String(8 * 1024 ** 3),
      });
    });

    it("reports no limit as null", () => {
      const unlimited = { ...limits, memberLimit: null, storageLimitBytes: null };

      expect(EventMapper.toResponseDto(event, null, unlimited, usage, 0, AccessLevel.ORGANIZER).limits).toEqual({
        members: null,
        storageBytes: null,
      });
    });

    it("reports a CLOSED gallery once the close time has passed, and once the close job has run", () => {
      const past = new Date(Date.now() - 60_000);

      expect(
        EventMapper.toResponseDto({ ...event, galleryClosesAt: past }, null, limits, usage, 0, AccessLevel.ORGANIZER)
          .galleryState,
      ).toBe("CLOSED");
      expect(
        EventMapper.toResponseDto({ ...event, galleryClosedAt: past }, null, limits, usage, 0, AccessLevel.ORGANIZER)
          .galleryState,
      ).toBe("CLOSED");
      expect(
        EventMapper.toResponseDto(
          { ...event, galleryClosesAt: new Date(Date.now() + 60_000) },
          null,
          limits,
          usage,
          0,
          AccessLevel.ORGANIZER,
        ).galleryState,
      ).toBe("OPEN");
    });

    it("reports an UPCOMING gallery before it opens, with the length the host picked", () => {
      const galleryOpensAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const galleryClosesAt = new Date(galleryOpensAt.getTime() + 7 * 24 * 60 * 60 * 1000);
      const upcoming = { ...event, date: galleryOpensAt, galleryOpensAt, galleryClosesAt, galleryWindowDays: 7 };

      expect(EventMapper.toResponseDto(upcoming, null, limits, usage, 0, AccessLevel.ORGANIZER)).toMatchObject({
        galleryState: "UPCOMING",
        galleryOpensAt,
        galleryClosesAt,
        galleryWindowDays: 7,
        galleryWindowOptions,
      });
    });

    it("reports a deactivated event as CLOSED, with when but not by whom", () => {
      const deactivatedAt = new Date(Date.now() - 60_000);
      const deactivatedById = "22222222-2222-2222-2222-222222222222";
      const deactivated = { ...event, galleryClosesAt: deactivatedAt, deactivatedAt, deactivatedById };

      const dto = EventMapper.toResponseDto(deactivated, null, limits, usage, 0, AccessLevel.ORGANIZER);

      expect(dto).toMatchObject({ galleryState: "CLOSED", deactivatedAt });
      expect(JSON.stringify(dto)).not.toContain(deactivatedById);
    });

    it("shows the photos of an event that was ended until they go, with no link to join", () => {
      const ended = { ...event, galleryClosesAt: new Date(Date.now() + 60_000), deactivatedAt: new Date() };

      expect(EventMapper.toResponseDto(ended, null, limits, usage, 0, AccessLevel.ORGANIZER)).toMatchObject({
        galleryState: "OPEN",
        invitationUrl: null,
      });
      // To someone who isn't in it, it is closed.
      expect(EventMapper.toPublicInviteResponseDto({ event: ended, hostName: null }).galleryState).toBe("CLOSED");
      expect(
        EventMapper.toInvitePreviewResponseDto({
          state: "EVENT_GALLERY_CLOSED",
          event: ended,
          token: inviteToken,
          accessLevel: AccessLevel.PARTICIPANT,
          memberCount: 4,
          memberLimit: 30,
          host: null,
        }).galleryState,
      ).toBe("CLOSED");
    });

    it("reports SUSPENDED over anything else, and hides the description", () => {
      const suspended = {
        ...event,
        description: "Our day",
        underReviewAt: new Date("2026-09-20T12:00:00.000Z"),
        suspendedAt: new Date("2026-09-21T12:00:00.000Z"),
      };

      const dto = EventMapper.toResponseDto(suspended, coverUrl, limits, usage, 0, AccessLevel.ORGANIZER);
      expect(dto.status).toBe("SUSPENDED");
      expect(dto.description).toBeNull();
    });

    it("reports UNDER_REVIEW once the event is under review", () => {
      const underReview = { ...event, underReviewAt: new Date("2026-09-20T12:00:00.000Z") };

      expect(EventMapper.toResponseDto(underReview, coverUrl, limits, usage, 0, AccessLevel.ORGANIZER).status).toBe(
        "UNDER_REVIEW",
      );
    });

    it("maps organizer invites into shareable URLs in role order", () => {
      const invites = [
        {
          id: "1",
          eventId: event.id,
          token: "org-token",
          accessLevel: AccessLevel.ORGANIZER,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "2",
          eventId: event.id,
          token: "viewer-token",
          accessLevel: AccessLevel.VIEWER,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "3",
          eventId: event.id,
          token: inviteToken,
          accessLevel: AccessLevel.PARTICIPANT,
          createdAt: now,
          updatedAt: now,
        },
      ];

      expect(EventMapper.toResponseDto(event, null, limits, usage, 0, AccessLevel.ORGANIZER, invites).invites).toEqual([
        { accessLevel: AccessLevel.PARTICIPANT, invitationUrl: `${EVENT_INVITATION_BASE_URL}?code=${inviteToken}` },
        { accessLevel: AccessLevel.VIEWER, invitationUrl: `${EVENT_INVITATION_BASE_URL}?code=viewer-token` },
        { accessLevel: AccessLevel.ORGANIZER, invitationUrl: `${EVENT_INVITATION_BASE_URL}?code=org-token` },
      ]);
    });

    it("reports a null coverUrl for an event without a cover", () => {
      expect(EventMapper.toResponseDto(event, null, limits, usage, 0, AccessLevel.ORGANIZER).coverUrl).toBeNull();
    });

    it("never exposes the cover's S3 key", () => {
      const coverS3Key = `event-covers/${event.id}/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa`;

      const result = EventMapper.toResponseDto(
        { ...event, coverS3Key },
        coverUrl,
        limits,
        usage,
        0,
        AccessLevel.ORGANIZER,
      );

      expect(JSON.stringify(result)).not.toContain(coverS3Key);
    });

    describe("the participant link", () => {
      const linkFor = (accessLevel: AccessLevel | undefined, changes: Partial<typeof event> = {}) =>
        EventMapper.toResponseDto({ ...event, ...changes }, null, limits, usage, 0, accessLevel as AccessLevel)
          .invitationUrl;
      const link = `${EVENT_INVITATION_BASE_URL}?code=${inviteToken}`;
      const hourAgo = new Date(Date.now() - 60 * 60 * 1000);

      it("goes to organizers and participants only, and to nobody whose role isn't known", () => {
        expect(linkFor(AccessLevel.ORGANIZER)).toBe(link);
        expect(linkFor(AccessLevel.PARTICIPANT)).toBe(link);
        expect(linkFor(AccessLevel.VIEWER)).toBeNull();
        expect(linkFor(undefined)).toBeNull();
      });

      it.each([
        ["closed on schedule", { galleryClosesAt: hourAgo }],
        ["was deactivated", { galleryClosesAt: hourAgo, deactivatedAt: hourAgo }],
      ])("goes to nobody once the event %s", (_, closed) => {
        expect(linkFor(AccessLevel.ORGANIZER, closed)).toBeNull();
        expect(linkFor(AccessLevel.PARTICIPANT, closed)).toBeNull();
      });
    });

    it("does not expose the raw invite token as the response invitationUrl", () => {
      const result = EventMapper.toResponseDto(event, null, limits, usage, 0, AccessLevel.ORGANIZER);

      expect(result.invitationUrl).not.toBe(inviteToken);
      expect(result.invitationUrl).toContain(inviteToken);
    });
  });

  describe("toParticipantResponseDto", () => {
    it("maps participant fields for the roster response", () => {
      const result = EventMapper.toParticipantResponseDto(participant);

      expect(result).toEqual({
        userId: participant.userId,
        username: participant.username,
        name: participant.name,
        accessLevel: participant.accessLevel,
        avatarUrl: participant.avatarUrl,
        isBlockedByCaller: true,
        photoCount: 31,
      });
    });
  });

  describe("toParticipantResponseDtoList", () => {
    it("maps each participant in the list", () => {
      const result = EventMapper.toParticipantResponseDtoList([
        participant,
        { ...participant, userId: "55555555-5555-5555-5555-555555555555", accessLevel: AccessLevel.VIEWER },
      ]);

      expect(result).toHaveLength(2);
      expect(result[1].accessLevel).toBe(AccessLevel.VIEWER);
    });
  });

  describe("toInvitePreviewResponseDto", () => {
    const preview: InvitePreview = {
      state: "JOINABLE",
      event: { ...event, coverS3Key: "event-covers/x/y" },
      token: inviteToken,
      accessLevel: AccessLevel.VIEWER,
      memberCount: 24,
      memberLimit: 30,
      host: { userId: "55555555-5555-5555-5555-555555555555", name: "Sam" },
    };

    it("maps the event's public details, the access level and the counts, with no cover, description or invites", () => {
      const dto = EventMapper.toInvitePreviewResponseDto(preview);

      expect(dto).toEqual({
        state: "JOINABLE",
        eventId: null,
        title: "Summer BBQ",
        timezone: "UTC",
        date: "2026-09-15",
        invitationUrl: `${EVENT_INVITATION_BASE_URL}?code=${inviteToken}`,
        accessLevel: AccessLevel.VIEWER,
        galleryState: "OPEN",
        galleryOpensAt: event.galleryOpensAt,
        galleryClosesAt: null,
        memberCount: 24,
        memberLimit: 30,
        host: { userId: null, name: "Sam" },
      });
    });

    it("gives the host's id only to someone who blocked them, to unblock them with", () => {
      const hostIdIn = (state: InvitePreview["state"]) =>
        EventMapper.toInvitePreviewResponseDto({ ...preview, state }).host?.userId;

      for (const state of Object.values(INVITE_PREVIEW_STATES)) {
        expect(hostIdIn(state)).toBe(state === "ORGANIZER_BLOCKED_BY_CALLER" ? preview.host?.userId : null);
      }
    });

    it("gives the event's id only to someone already on it", () => {
      expect(EventMapper.toInvitePreviewResponseDto({ ...preview, state: "ALREADY_A_MEMBER" }).eventId).toBe(event.id);
      expect(EventMapper.toInvitePreviewResponseDto({ ...preview, state: "REMOVED_FROM_EVENT" }).eventId).toBeNull();
    });

    it("names a suspended event and its host to its members only", () => {
      const suspended = { ...preview, event: { ...preview.event, suspendedAt: new Date() } };

      for (const state of Object.values(INVITE_PREVIEW_STATES)) {
        const { title, host } = EventMapper.toInvitePreviewResponseDto({ ...suspended, state });
        expect({ state, title, host }).toEqual(
          state === "ALREADY_A_MEMBER"
            ? { state, title: "Summer BBQ", host: { userId: null, name: "Sam" } }
            : { state, title: null, host: null },
        );
      }
    });

    it("keeps a null host", () => {
      expect(EventMapper.toInvitePreviewResponseDto({ ...preview, host: null }).host).toBeNull();
    });
  });

  describe("toBanResponseDto", () => {
    const bannedUserId = "44444444-4444-4444-4444-444444444444";
    const ban: EventBanWithUser = {
      id: "bbbbbbbb-0000-4000-8000-000000000001",
      eventId: event.id,
      userId: bannedUserId,
      bannedById: event.creatorId,
      bannedByStaffId: null,
      createdAt: now,
      user: {
        id: bannedUserId,
        providerSub: "auth0|banned",
        deletionStartedAt: null,
        auth0DeletedAt: null,
        deletionPhotoPolicy: null,
        deletionAttempts: 0,
        deletionClaimedUntil: null,
        termsAcceptedAt: null,
        platformRole: null,
        suspendedAt: null,
        createdAt: now,
        updatedAt: now,
        details: {
          id: "dddddddd-0000-4000-8000-000000000001",
          userId: bannedUserId,
          username: "target.user",
          name: "Target User",
          avatarS3Key: null,
          avatarSha256: null,
          createdAt: now,
          updatedAt: now,
        },
      },
    };

    it("maps a ban with the member's name and username, and nulls once the profile is gone", () => {
      expect(EventMapper.toBanResponseDto(ban)).toEqual({
        userId: bannedUserId,
        name: "Target User",
        username: "target.user",
      });
      expect(EventMapper.toBanResponseDto({ ...ban, user: { ...ban.user, details: null } })).toEqual({
        userId: bannedUserId,
        name: null,
        username: null,
      });
    });
  });
});
