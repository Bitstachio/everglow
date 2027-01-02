import { randomUUID } from "crypto";
import { AccessLevel, Prisma, PrismaClient } from "generated/prisma/client";
import { coverVersionOf } from "src/moderation/platform/event-covers";
import { buildPhotoS3Key } from "src/photos/photos.constants";
import { cleanUp } from "../helpers";

export const SUB_PREFIX = "dbtest|matrix|";

const { ORGANIZER, PARTICIPANT, VIEWER } = AccessLevel;
const DAY_MS = 24 * 60 * 60_000;

/** Callers signed in to the admin dashboard. Everyone else who signs in uses the phone app. */
export const DASHBOARD_CALLERS = [
  /** A platform moderator who uses the app as well. */
  "dashboardModerator",
  /** A platform admin who never opened the app: a moderator in every answer of the tables. */
  "dashboardAdmin",
  /** A moderator whose own account in the app is suspended and being deleted, which changes nothing here. */
  "dashboardLeavingApp",
  /** An onboarded account of someone who isn't staff. */
  "dashboardNotStaff",
  /** Someone who never opened the app and isn't staff: Auth0 knows them, we have no row for them. */
  "dashboardNoAccount",
  /** A moderator who was disabled. */
  "dashboardDisabled",
] as const;
export type DashboardCaller = (typeof DASHBOARD_CALLERS)[number];

/** Every kind of caller, in the column order of the tables. `signedOut` sends no token. */
export const CALLERS = [
  "signedOut",
  /** Signed in, with no profile yet. */
  "notOnboarded",
  /** Onboarded before the terms were asked for; not a member. */
  "noTerms",
  /** Organizes another event, so a role held elsewhere must not count here. */
  "stranger",
  /** Removed from the event by an organizer. */
  "banned",
  /** Not a member; an organizer blocked them. */
  "blocked",
  "viewer",
  "participant",
  /** A participant the photo's uploader blocked. */
  "blockedMember",
  /** A participant who reported the photo, a member and the event. */
  "reporter",
  /** The participant the member report is about. */
  "reported",
  /** The participant who took the photo. */
  "uploader",
  /** One of two organizers. */
  "organizer",
  /** The only organizer. */
  "lastOrganizer",
  /** An organizer the platform suspended. */
  "suspended",
  /** An organizer whose account deletion has started. */
  "deleting",
  /** A platform moderator who is not in the event, signed in to the phone app. */
  "moderator",
  ...DASHBOARD_CALLERS,
] as const;
export type Caller = (typeof CALLERS)[number];

export const isDashboardCaller = (caller: Caller): boolean => (DASHBOARD_CALLERS as readonly Caller[]).includes(caller);

export const EVENT_STATES = [
  "open",
  "upcoming",
  "closed",
  "deactivated",
  "suspended",
  "underReview",
  "deleted",
] as const;
export type EventState = (typeof EVENT_STATES)[number];

/** People the routes act on, who never call themselves. */
type Extra = "host" | "target";
type Person = Exclude<Caller, "signedOut"> | Extra;

/** Who has a `User` row. The others only have an id their sign-in id is made of. */
const hasAccount = (person: Person): boolean => person !== "dashboardNoAccount" && person !== "dashboardAdmin";
const STAFF: Person[] = [
  "moderator",
  "dashboardModerator",
  "dashboardAdmin",
  "dashboardLeavingApp",
  "dashboardDisabled",
];
const SUSPENDED: Person[] = ["suspended", "dashboardLeavingApp"];
const DELETING: Person[] = ["deleting", "dashboardLeavingApp"];

const MEMBERS: Partial<Record<Person, AccessLevel>> = {
  host: ORGANIZER,
  target: PARTICIPANT,
  viewer: VIEWER,
  participant: PARTICIPANT,
  blockedMember: PARTICIPANT,
  reporter: PARTICIPANT,
  reported: PARTICIPANT,
  uploader: PARTICIPANT,
  organizer: ORGANIZER,
  suspended: ORGANIZER,
  deleting: ORGANIZER,
};

export type World = {
  ids: Record<Person, string>;
  eventId: string;
  /** The event's state as a moderator's page shows it. */
  shown: { suspendedAt: Date | null; underReviewAt: Date | null };
  /** Since when the suspended accounts are. */
  accountsSuspendedAt: Date;
  /** Tells its cover from another one. */
  coverVersion: string;
  /** When the report about the event was filed. */
  reportedAt: Date;
  participantToken: string;
  viewerToken: string;
  photoId: string;
  /** The reporter's open reports, by target. */
  reports: { photo: string; member: string; event: string };
  /** The host's phone. */
  deviceId: string;
  /** One the uploader minted and has not confirmed. */
  pendingPhotoId: string;
};

export type WorldOptions = {
  state: EventState;
  /** Makes `lastOrganizer` the only organizer, in place of the host and the others. */
  soleOrganizer: boolean;
  /** Nothing in the event is reported. */
  withoutReports: boolean;
};

const scheduleOf = (state: EventState): Partial<Prisma.EventUncheckedCreateInput> => {
  const at = (days: number) => new Date(Date.now() + days * DAY_MS);
  switch (state) {
    case "upcoming":
      return { galleryOpensAt: at(10), galleryClosesAt: at(17) };
    case "closed":
      return { galleryOpensAt: at(-10), galleryClosesAt: at(-3), galleryClosedAt: at(-3) };
    case "deactivated":
      return { galleryOpensAt: at(-2), galleryClosesAt: at(-1), deactivatedAt: at(-1) };
    case "suspended":
      return { galleryOpensAt: at(-1), galleryClosesAt: at(6), suspendedAt: at(0) };
    case "underReview":
      return { galleryOpensAt: at(-1), galleryClosesAt: at(6), underReviewAt: at(0) };
    default:
      return { galleryOpensAt: at(-1), galleryClosesAt: at(6) };
  }
};

/** Most of the id: a run makes thousands of people, and 8 characters of it were now and then the same for two. */
const usernameOf = (id: string): string => `mx${id.replaceAll("-", "").slice(0, 24)}`;

/** How long the member report is held. */
export const HELD_UNTIL = new Date("2030-01-01T00:00:00.000Z");

/** One event with every kind of member in it, its reports, bans and blocks, and the people outside it. */
export const createWorld = async (
  client: PrismaClient,
  planId: string,
  { state, soleOrganizer, withoutReports }: WorldOptions,
): Promise<World> => {
  const people: Person[] = [...CALLERS.filter((caller) => caller !== "signedOut"), "host", "target"];
  const ids = Object.fromEntries(people.map((person) => [person, randomUUID()])) as Record<Person, string>;
  const now = new Date();

  await client.user.createMany({
    data: people.filter(hasAccount).map((person) => ({
      id: ids[person],
      providerSub: `${SUB_PREFIX}${ids[person]}`,
      termsAcceptedAt: person === "noTerms" || person === "notOnboarded" ? null : now,
      suspendedAt: SUSPENDED.includes(person) ? now : null,
      deletionStartedAt: DELETING.includes(person) ? now : null,
    })),
  });
  // Their staff ids are their own: only the sign-in is the same as their account's.
  await client.staff.createMany({
    data: STAFF.map((person) => ({
      providerSub: `${SUB_PREFIX}${ids[person]}`,
      name: `Matrix ${person}`,
      role: person === "dashboardAdmin" ? "ADMIN" : "MODERATOR",
      disabledAt: person === "dashboardDisabled" ? now : null,
    })),
  });
  await client.userDetails.createMany({
    data: people
      .filter((person) => person !== "notOnboarded" && hasAccount(person))
      .map((person) => ({ userId: ids[person], username: usernameOf(ids[person]), name: `Matrix ${person}` })),
  });

  const eventId = randomUUID();
  const members = Object.entries(MEMBERS).filter(([, accessLevel]) => !soleOrganizer || accessLevel !== ORGANIZER) as [
    Person,
    AccessLevel,
  ][];
  if (soleOrganizer) members.push(["lastOrganizer", ORGANIZER]);
  const organizer = soleOrganizer ? "lastOrganizer" : "host";
  const participantToken = randomUUID();
  const viewerToken = randomUUID();
  const photoId = randomUUID();
  const pendingPhotoId = randomUUID();
  const reports = { photo: randomUUID(), member: randomUUID(), event: randomUUID() };
  const deviceId = randomUUID();

  const coverS3Key = `event-covers/${eventId}/${randomUUID()}`;
  const schedule = scheduleOf(state);
  const shown = {
    suspendedAt: (schedule.suspendedAt as Date | undefined) ?? null,
    underReviewAt: (schedule.underReviewAt as Date | undefined) ?? null,
  };

  await client.event.create({
    data: {
      id: eventId,
      title: "Matrix party",
      description: "Bring a dish",
      date: now,
      timezone: "UTC",
      planId,
      creatorId: ids[organizer],
      invitationUrl: participantToken,
      coverS3Key,
      coverUpdatedById: ids[organizer],
      ...(schedule as { galleryOpensAt: Date }),
      ...(state === "deactivated" && { deactivatedById: ids[organizer] }),
      invites: {
        create: [
          { token: participantToken, accessLevel: PARTICIPANT },
          { token: viewerToken, accessLevel: VIEWER },
        ],
      },
      eventAccesses: {
        createMany: {
          data: members.map(([person, accessLevel]) => ({ userId: ids[person], accessLevel })),
        },
      },
      photos: {
        createMany: {
          data: [photoId, pendingPhotoId].map((id) => ({
            id,
            addedById: ids.uploader,
            s3Key: buildPhotoS3Key(eventId, id),
            contentType: "image/jpeg",
            sizeBytes: 1024,
            status: id === photoId ? ("READY" as const) : ("PENDING" as const),
          })),
        },
      },
      bans: { create: { userId: ids.banned, bannedById: ids[organizer] } },
    },
  });
  const elsewhere = randomUUID();
  await client.event.create({
    data: {
      id: elsewhere,
      title: "Another party",
      date: now,
      timezone: "UTC",
      planId,
      creatorId: ids.stranger,
      invitationUrl: elsewhere,
      galleryOpensAt: now,
      eventAccesses: { create: { userId: ids.stranger, accessLevel: ORGANIZER } },
    },
  });
  await client.userBlock.createMany({
    data: [
      { blockerId: ids[organizer], blockedId: ids.blocked },
      { blockerId: ids.uploader, blockedId: ids.blockedMember },
    ],
  });
  await client.userDevice.create({
    data: { id: deviceId, userId: ids.host, token: `ExponentPushToken[${deviceId}]`, platform: "IOS" },
  });
  if (!withoutReports) {
    const common = { eventId, eventTitle: "Matrix party", reporterId: ids.reporter };
    await client.report.createMany({
      data: [
        { ...common, id: reports.photo, targetType: "PHOTO", photoId, reportedUserId: ids.uploader, reason: "SPAM" },
        {
          ...common,
          id: reports.member,
          targetType: "MEMBER",
          reportedUserId: ids.reported,
          reason: "HARASSMENT",
          holdUntil: HELD_UNTIL,
          holdReason: "LEGAL",
        },
        {
          ...common,
          id: reports.event,
          targetType: "EVENT",
          reason: "OTHER",
          queue: "PLATFORM",
          escalationReasons: ["TARGET_IS_EVENT"],
          escalatedAt: now,
          createdAt: now,
        },
      ],
    });
    await client.reportEvidence.create({
      data: {
        reportId: reports.event,
        objectS3Key: `event-covers/${eventId}/${randomUUID()}`,
        contentType: "image/jpeg",
      },
    });
  }
  if (state === "deleted") {
    // As the platform's delete leaves it: closed reports outlive their event.
    await client.report.updateMany({
      where: { eventId },
      data: { status: "ACTIONED", closedReason: "EVENT_DELETED", closedByRole: "PLATFORM", resolvedAt: now },
    });
    await client.event.delete({ where: { id: eventId } });
  }

  return {
    ids,
    eventId,
    shown,
    accountsSuspendedAt: now,
    coverVersion: coverVersionOf(coverS3Key)!,
    reportedAt: now,
    participantToken,
    viewerToken,
    photoId,
    pendingPhotoId,
    reports,
    deviceId,
  };
};

/** Everything the suite made, events its callers created through the API included. */
export const deleteWorlds = async (client: PrismaClient, worlds: World[]): Promise<void> => {
  const people = worlds.flatMap((world) => Object.values(world.ids));
  await client.report.deleteMany({ where: { id: { in: worlds.flatMap((world) => Object.values(world.reports)) } } });
  await client.deletedProviderSub.deleteMany({ where: { formerUserId: { in: people } } });
  const created = await client.event.findMany({ where: { creatorId: { in: people } }, select: { id: true } });
  await cleanUp(client, [...worlds.map((world) => world.eventId), ...created.map(({ id }) => id)], SUB_PREFIX);
};

/** A hash of every row a request could change in the world, so "nothing changed" is one comparison. */
export const fingerprint = async (client: PrismaClient, world: World): Promise<string> => {
  const people = Object.values(world.ids);
  // By sign-in id as well, so an account created for someone who had none counts as a change.
  const subs = people.map((id) => `${SUB_PREFIX}${id}`);
  const [row] = await client.$queryRaw<{ hash: string }[]>`
    SELECT md5(string_agg(line, '|' ORDER BY line)) AS hash FROM (
      SELECT e::text AS line FROM "Event" e WHERE e.id = ${world.eventId}::uuid OR e."creatorId" = ANY(${people}::uuid[])
      UNION ALL SELECT i::text FROM "EventInvite" i WHERE i."eventId" = ${world.eventId}::uuid
      UNION ALL SELECT a::text FROM "EventAccess" a WHERE a."userId" = ANY(${people}::uuid[])
      UNION ALL SELECT b::text FROM "EventBan" b WHERE b."userId" = ANY(${people}::uuid[])
      UNION ALL SELECT p::text FROM "Photo" p WHERE p."eventId" = ${world.eventId}::uuid
      UNION ALL SELECT r::text FROM "Report" r WHERE r.id = ANY(${Object.values(world.reports)}::uuid[]) OR r."eventId" = ${world.eventId}::uuid
      UNION ALL SELECT k::text FROM "UserBlock" k WHERE k."blockerId" = ANY(${people}::uuid[])
      UNION ALL SELECT d::text FROM "UserDevice" d WHERE d."userId" = ANY(${people}::uuid[])
      UNION ALL SELECT u::text FROM "User" u WHERE u.id = ANY(${people}::uuid[]) OR u."providerSub" = ANY(${subs})
      UNION ALL SELECT s::text FROM "Staff" s WHERE s."providerSub" = ANY(${subs})
      UNION ALL SELECT t::text FROM "UserDetails" t WHERE t."userId" = ANY(${people}::uuid[])
    ) rows`;
  return row.hash;
};
