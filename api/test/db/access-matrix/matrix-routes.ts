import { randomUUID } from "crypto";
import { HELD_UNTIL, Caller, CALLERS, EventState, World } from "./matrix-world";

/** Callers who mostly get the same answer. Whoever the platform or the guard stops is in none of them. */
const GROUPS = {
  /** Signed in, not in the event. */
  outsiders: ["notOnboarded", "noTerms", "stranger", "banned", "blocked", "moderator"],
  /** In the event, without organizing it. */
  members: ["viewer", "participant", "blockedMember", "reporter", "reported", "uploader"],
  organizers: ["organizer", "lastOrganizer"],
} satisfies Record<string, Caller[]>;
type Group = keyof typeof GROUPS | "everyone";

/** `"200"`, or a refusal with its code: `"403 ORGANIZER_ONLY"`. */
type Answer = `${number}` | `${number} ${string}`;
/** A caller's own entry wins over their group's, and a group's over `everyone`. */
type Answers = Partial<Record<Caller | Group, Answer>>;

/** What the guard answers before any route runs, for the accounts and the sign-ins it stops. */
const GUARD: Answers = {
  signedOut: "401 UNAUTHORIZED",
  suspended: "403 ACCOUNT_SUSPENDED",
  deleting: "401 ACCOUNT_DELETION_IN_PROGRESS",
  // The phone app's routes take no dashboard token, whoever it belongs to.
  dashboardModerator: "403 TOKEN_NOT_FOR_ROUTE",
  dashboardAdmin: "403 TOKEN_NOT_FOR_ROUTE",
  dashboardNoRole: "403 TOKEN_NOT_FOR_ROUTE",
  dashboardNoAccount: "403 TOKEN_NOT_FOR_ROUTE",
  dashboardSuspended: "403 TOKEN_NOT_FOR_ROUTE",
  dashboardDeleting: "403 TOKEN_NOT_FOR_ROUTE",
};
/** A route with no sign-in: every caller is told the same, whatever they send. */
const anyone = (answer: Answer): Answers => Object.fromEntries(CALLERS.map((caller) => [caller, answer])) as Answers;
const EVENT_GONE: Answers = { everyone: "404 NOT_FOUND" };

export type MatrixRoute = {
  /** `"METHOD /path"` as the controller declares it, without the global prefix. */
  key: string;
  path: (world: World) => string;
  body?: (world: World) => Record<string, unknown>;
  /** The answers for an open event, and for every event when the route isn't about one. */
  answers: Answers;
  /** Where another state of the event changes them. `closed` also covers a deactivated event. */
  when?: Partial<Record<Exclude<EventState, "open" | "deactivated">, Answers>>;
  /** Whether the route is about an event, so every state is checked. */
  aboutEvent: boolean;
  /** Runs against an event nobody reported. */
  withoutReports?: boolean;
};

const answerIn = (answers: Answers, caller: Caller): Answer | undefined => {
  const group = (Object.keys(GROUPS) as (keyof typeof GROUPS)[]).find((name) =>
    (GROUPS[name] as Caller[]).includes(caller),
  );
  // An admin may do what a moderator may, unless a row says otherwise.
  if (caller === "dashboardAdmin") return answers.dashboardAdmin ?? answers.dashboardModerator;
  return answers[caller] ?? (group && (answers[group] ?? answers.everyone));
};

/** The whole row of the matrix: what each caller is answered, with the event in `state`. */
export const expectedAnswers = (route: MatrixRoute, state: EventState): Record<Caller, Answer | undefined> => {
  const inState = state === "deactivated" ? route.when?.closed : state === "open" ? undefined : route.when?.[state];
  return Object.fromEntries(
    CALLERS.map((caller) => [
      caller,
      (inState && answerIn(inState, caller)) ?? answerIn(route.answers, caller) ?? GUARD[caller],
    ]),
  ) as Record<Caller, Answer | undefined>;
};

type Options = Partial<Pick<MatrixRoute, "path" | "body" | "when" | "withoutReports">>;

/** A route about the caller's account, or one only a moderator may use across events. */
const account = (key: string, answers: Answers, options: Options = {}): MatrixRoute => ({
  key,
  answers,
  path: () => key.split(" ")[1],
  aboutEvent: false,
  ...options,
});

/** A route about an event, or something in it: gone with the event unless `when.deleted` says otherwise. */
const event = (key: string, answers: Answers, { when, ...options }: Options = {}): MatrixRoute => ({
  key,
  answers,
  path: (world) =>
    key
      .split(" ")[1]
      .replace(":eventId", world.eventId)
      .replace(":photoId", world.photoId)
      .replace(":targetUserId", world.ids.target)
      .replace(":token", world.participantToken),
  aboutEvent: true,
  when: { deleted: EVENT_GONE, ...when },
  ...options,
});

const MEMBERS_ONLY: Answers = { outsiders: "403 FORBIDDEN" };
const ORGANIZERS_ONLY: Answers = { outsiders: "403 FORBIDDEN", members: "403 ORGANIZER_ONLY" };
/** `/admin` takes only the dashboard's tokens: the phone app's are refused before the account is looked at. */
const MODERATORS_ONLY: Answers = {
  everyone: "403 TOKEN_NOT_FOR_ROUTE",
  suspended: "403 TOKEN_NOT_FOR_ROUTE",
  deleting: "403 TOKEN_NOT_FOR_ROUTE",
  dashboardNoRole: "403 PLATFORM_MODERATOR_ONLY",
  dashboardNoAccount: "403 PLATFORM_MODERATOR_ONLY",
  dashboardSuspended: "403 ACCOUNT_SUSPENDED",
  dashboardDeleting: "401 ACCOUNT_DELETION_IN_PROGRESS",
};
const SUSPENDED_FOR_ORGANIZERS: Options["when"] = { suspended: { organizers: "403 EVENT_SUSPENDED" } };
/** Nobody sees the photos of a closed or suspended event. */
const NO_PHOTOS_SHOWN: Options["when"] = {
  closed: { members: "404 NOT_FOUND", organizers: "404 NOT_FOUND" },
  suspended: { members: "404 NOT_FOUND", organizers: "404 NOT_FOUND" },
};

const inDays = (days: number): string => new Date(Date.now() + days * 24 * 60 * 60_000).toISOString();
const image = { contentType: "image/jpeg", sizeBytes: 1024 };

/** A platform route about an event: whoever isn't a moderator hears only that, whatever became of the event. */
const platform = (key: string, body?: MatrixRoute["body"], answer: Answer = "204"): MatrixRoute =>
  event(
    key,
    { ...MODERATORS_ONLY, dashboardModerator: answer },
    { body, when: { deleted: { dashboardModerator: "404 NOT_FOUND" } } },
  );

/** No event here loses a photo to a decision: the open ones have members, and nothing keeps the closed ones' photos. */
const NO_LOSS = { photos: 0, event: false };

/** A platform route about the event's own report, which outlives the event. */
const platformReport = (key: string, body?: MatrixRoute["body"], whenDeleted: Answers = {}): MatrixRoute =>
  event(
    key,
    { ...MODERATORS_ONLY, dashboardModerator: "200" },
    {
      body,
      path: (world) => key.split(" ")[1].replace(":reportId", world.reports.event),
      when: { deleted: whenDeleted },
    },
  );

/**
 * Every route, with who gets what. Each request is valid in itself, so the
 * answer depends on the caller and the event alone. The rules are in
 * docs/moderation.md §2 to §8, docs/event-quotas.md and
 * docs/account-deletion.md §4; a row changes only together with them.
 */
export const ROUTES: MatrixRoute[] = [
  account("GET /", anyone("200")),
  account("GET /health/database", anyone("200")),
  account("GET /app/minimum-versions", anyone("200")),

  // The caller's own account. A suspended one reads and deletes itself, and keeps its devices up to date.
  account(
    "POST /users/me/onboarding",
    { everyone: "409 DETAILS_ALREADY_EXIST", notOnboarded: "201" },
    { body: () => ({ name: "New", username: `mxn${randomUUID().slice(0, 8)}`, acceptedTerms: true }) },
  ),
  account(
    "GET /users/username-availability",
    { everyone: "200" },
    { path: () => "/users/username-availability?username=mxfree" },
  ),
  account("GET /users/me", { everyone: "200", suspended: "200" }),
  account("GET /users/me/limits", { everyone: "200" }),
  account(
    "PATCH /users/me",
    { everyone: "200", notOnboarded: "422 ONBOARDING_INCOMPLETE" },
    { body: () => ({ name: "Renamed" }) },
  ),
  account(
    "POST /users/me/avatar/upload-url",
    { everyone: "201", notOnboarded: "422 ONBOARDING_INCOMPLETE" },
    { body: () => image },
  ),
  account(
    "PUT /users/me/avatar",
    { everyone: "200", notOnboarded: "422 ONBOARDING_INCOMPLETE" },
    { body: () => ({ uploadId: randomUUID() }) },
  ),
  account("DELETE /users/me/avatar", { everyone: "204", notOnboarded: "422 ONBOARDING_INCOMPLETE" }),
  // The suite's accounts have no password of their own to change.
  account("POST /users/me/password-change-ticket", { everyone: "403 PASSWORD_CHANGE_NOT_AVAILABLE" }),
  account(
    "GET /users/me/deletion-preview",
    { everyone: "200", suspended: "200" },
    { path: () => "/users/me/deletion-preview?photos=KEEP" },
  ),
  account(
    "DELETE /users/me",
    { everyone: "204", suspended: "204", deleting: "204" },
    { path: () => "/users/me?photos=KEEP" },
  ),
  account(
    "PUT /users/me/devices",
    { everyone: "200", suspended: "200" },
    { body: () => ({ token: `ExponentPushToken[${randomUUID()}]`, platform: "IOS" }) },
  ),
  // Someone else's phone: the answer is the same as for one that doesn't exist, and nothing is removed.
  account(
    "DELETE /users/me/devices/:deviceId",
    { everyone: "204", suspended: "204" },
    { path: (world) => `/users/me/devices/${world.deviceId}` },
  ),
  account("GET /users/me/blocks", { everyone: "200" }),
  // Only someone in an event with the caller can be blocked; anyone else reads as an unknown id.
  account(
    "PUT /users/me/blocks/:userId",
    { outsiders: "404 NOT_FOUND", members: "200", organizers: "200" },
    { path: (world) => `/users/me/blocks/${world.ids.target}` },
  ),
  account(
    "DELETE /users/me/blocks/:userId",
    { everyone: "204" },
    { path: (world) => `/users/me/blocks/${world.ids.target}` },
  ),

  account(
    "POST /events",
    { everyone: "201", notOnboarded: "422 ONBOARDING_INCOMPLETE" },
    { body: () => ({ title: "Another", date: new Date().toISOString().slice(0, 10), timezone: "UTC" }) },
  ),
  // Everyone gets a list. Which events are in it is `MAY_RECEIVE`'s business.
  event("GET /events", { everyone: "200" }, { when: { deleted: {} } }),
  event(
    "POST /events/join",
    {
      members: "409 ALREADY_A_MEMBER",
      organizers: "409 ALREADY_A_MEMBER",
      stranger: "201",
      moderator: "201",
      notOnboarded: "422 ONBOARDING_INCOMPLETE",
      noTerms: "403 TERMS_NOT_ACCEPTED",
      banned: "403 REMOVED_FROM_EVENT",
      blocked: "404 NOT_FOUND",
    },
    {
      body: (world) => ({ invitationUrl: world.participantToken }),
      when: {
        closed: {
          stranger: "403 EVENT_GALLERY_CLOSED",
          moderator: "403 EVENT_GALLERY_CLOSED",
          banned: "403 EVENT_GALLERY_CLOSED",
        },
        suspended: { stranger: "403 EVENT_SUSPENDED", moderator: "403 EVENT_SUSPENDED" },
        underReview: { stranger: "403 EVENT_UNDER_REVIEW", moderator: "403 EVENT_UNDER_REVIEW" },
        deleted: {
          ...EVENT_GONE,
          notOnboarded: "422 ONBOARDING_INCOMPLETE",
          noTerms: "403 TERMS_NOT_ACCEPTED",
        },
      },
    },
  ),
  event("GET /events/invites/:token/preview", { everyone: "200", blocked: "404 NOT_FOUND" }),
  // The public invite page: no sign-in, so every caller gets the same answer.
  event("GET /events/invites/:token/public", anyone("200"), {
    when: {
      suspended: anyone("404 NOT_FOUND"),
      underReview: anyone("404 NOT_FOUND"),
      deleted: anyone("404 NOT_FOUND"),
    },
  }),

  event("GET /events/:eventId", { ...MEMBERS_ONLY, members: "200", organizers: "200" }),
  event(
    "PATCH /events/:eventId",
    { ...ORGANIZERS_ONLY, organizers: "200" },
    { body: () => ({ title: "Renamed" }), when: SUSPENDED_FOR_ORGANIZERS },
  ),
  event("POST /events/:eventId/deactivate", { ...ORGANIZERS_ONLY, organizers: "200" }),
  event(
    "DELETE /events/:eventId",
    { ...ORGANIZERS_ONLY, organizers: "403 EVENT_STILL_ACTIVE" },
    { withoutReports: true, when: { ...SUSPENDED_FOR_ORGANIZERS, closed: { organizers: "204" } } },
  ),
  event("POST /events/:eventId/leave", {
    outsiders: "403 NOT_A_MEMBER",
    members: "204",
    organizer: "204",
    lastOrganizer: "422 LAST_ORGANIZER",
  }),
  event("GET /events/:eventId/participants", { ...MEMBERS_ONLY, members: "200", organizers: "200" }),
  event(
    "PUT /events/:eventId/participants/:targetUserId/access",
    { ...ORGANIZERS_ONLY, organizers: "200" },
    { body: () => ({ accessLevel: "VIEWER" }), when: SUSPENDED_FOR_ORGANIZERS },
  ),
  event(
    "DELETE /events/:eventId/participants/:targetUserId",
    { ...ORGANIZERS_ONLY, organizers: "204" },
    { when: SUSPENDED_FOR_ORGANIZERS },
  ),
  event("GET /events/:eventId/bans", { ...ORGANIZERS_ONLY, organizers: "200" }),
  event(
    "DELETE /events/:eventId/bans/:userId",
    { ...ORGANIZERS_ONLY, organizers: "204" },
    { path: (world) => `/events/${world.eventId}/bans/${world.ids.banned}`, when: SUSPENDED_FOR_ORGANIZERS },
  ),
  event(
    "POST /events/:eventId/regenerate-url",
    { ...ORGANIZERS_ONLY, organizers: "201" },
    { when: { ...SUSPENDED_FOR_ORGANIZERS, closed: { organizers: "403 EVENT_GALLERY_CLOSED" } } },
  ),
  event(
    "POST /events/:eventId/invites/:accessLevel/regenerate",
    { ...ORGANIZERS_ONLY, organizers: "201" },
    {
      path: (world) => `/events/${world.eventId}/invites/VIEWER/regenerate`,
      when: { ...SUSPENDED_FOR_ORGANIZERS, closed: { organizers: "403 EVENT_GALLERY_CLOSED" } },
    },
  ),
  event(
    "POST /events/:eventId/cover/upload-url",
    { ...ORGANIZERS_ONLY, organizers: "201" },
    { body: () => image, when: SUSPENDED_FOR_ORGANIZERS },
  ),
  event(
    "PUT /events/:eventId/cover",
    { ...ORGANIZERS_ONLY, organizers: "200" },
    { body: () => ({ uploadId: randomUUID() }), when: SUSPENDED_FOR_ORGANIZERS },
  ),
  event("DELETE /events/:eventId/cover", { ...ORGANIZERS_ONLY, organizers: "204" }, { when: SUSPENDED_FOR_ORGANIZERS }),

  event(
    "POST /events/:eventId/photos/upload-urls",
    { ...MEMBERS_ONLY, members: "201", organizers: "201", viewer: "403 VIEWER_CANNOT_UPLOAD" },
    {
      body: () => ({ files: [image] }),
      when: Object.fromEntries(
        (
          [
            ["upcoming", "403 EVENT_GALLERY_NOT_OPEN"],
            ["closed", "403 EVENT_GALLERY_CLOSED"],
            ["suspended", "403 EVENT_SUSPENDED"],
            ["underReview", "403 EVENT_UNDER_REVIEW"],
          ] as const
        ).map(([state, refusal]) => [
          state,
          { members: refusal, organizers: refusal, viewer: "403 VIEWER_CANNOT_UPLOAD" } satisfies Answers,
        ]),
      ),
    },
  ),
  // The uploader's slot: to anyone else it reads as NOT_FOUND inside the 201, and stays as it was.
  event(
    "POST /events/:eventId/photos/confirm",
    { ...MEMBERS_ONLY, members: "201", organizers: "201", viewer: "403 VIEWER_CANNOT_UPLOAD" },
    { body: (world) => ({ photoIds: [world.pendingPhotoId] }) },
  ),
  event("GET /events/:eventId/photos", { ...MEMBERS_ONLY, members: "200", organizers: "200" }),
  event(
    "GET /photos/:photoId",
    {
      ...MEMBERS_ONLY,
      members: "200",
      organizers: "200",
      blockedMember: "404 NOT_FOUND",
      reporter: "404 NOT_FOUND",
    },
    { when: NO_PHOTOS_SHOWN },
  ),
  // Someone else's photo that the caller can't open is unknown here too; the uploader can always take theirs back.
  event(
    "DELETE /photos/:photoId",
    {
      ...ORGANIZERS_ONLY,
      organizers: "204",
      uploader: "204",
      blockedMember: "404 NOT_FOUND",
      reporter: "404 NOT_FOUND",
    },
    {
      when: {
        closed: { members: "404 NOT_FOUND", organizers: "404 NOT_FOUND", uploader: "204" },
        suspended: { members: "404 NOT_FOUND", organizers: "403 EVENT_SUSPENDED", uploader: "204" },
        underReview: { organizers: "403 EVENT_UNDER_REVIEW" },
      },
    },
  ),

  // The reporter already has an open report on each target: they get it back.
  event(
    "POST /photos/:photoId/reports",
    {
      ...MEMBERS_ONLY,
      members: "201",
      organizers: "201",
      blockedMember: "404 NOT_FOUND",
      uploader: "403 CANNOT_REPORT_SELF",
    },
    {
      body: () => ({ reason: "SPAM" }),
      when: Object.fromEntries(
        Object.entries(NO_PHOTOS_SHOWN).map(([state, answers]) => [
          state,
          { ...answers, reporter: "201", uploader: "403 CANNOT_REPORT_SELF" },
        ]),
      ),
    },
  ),
  event(
    "POST /events/:eventId/participants/:targetUserId/reports",
    { ...MEMBERS_ONLY, members: "201", organizers: "201", reported: "403 CANNOT_REPORT_SELF" },
    {
      path: (world) => `/events/${world.eventId}/participants/${world.ids.reported}/reports`,
      body: () => ({ reason: "HARASSMENT" }),
    },
  ),
  event(
    "POST /events/:eventId/reports",
    { ...MEMBERS_ONLY, members: "201", organizers: "201" },
    { body: () => ({ reason: "OTHER" }) },
  ),
  event("GET /events/:eventId/reports", { ...ORGANIZERS_ONLY, organizers: "200" }),
  event(
    "PATCH /reports/:reportId",
    { ...ORGANIZERS_ONLY, organizers: "200" },
    {
      path: (world) => `/reports/${world.reports.member}`,
      body: () => ({ action: "DISMISS" }),
      when: SUSPENDED_FOR_ORGANIZERS,
    },
  ),

  account("GET /admin/me", { ...MODERATORS_ONLY, dashboardModerator: "200" }),
  account("GET /admin/metrics/overview", { ...MODERATORS_ONLY, dashboardModerator: "200" }),
  account("GET /admin/metrics/growth", { ...MODERATORS_ONLY, dashboardModerator: "200" }),
  account("GET /admin/metrics/events", { ...MODERATORS_ONLY, dashboardModerator: "200" }),
  account("GET /admin/metrics/plans", { ...MODERATORS_ONLY, dashboardModerator: "200" }),
  account("GET /admin/metrics/safety", { ...MODERATORS_ONLY, dashboardModerator: "200" }),
  account("GET /admin/metrics/app-health", { ...MODERATORS_ONLY, dashboardModerator: "200" }),
  account("GET /admin/users", { ...MODERATORS_ONLY, dashboardModerator: "200" }),
  account(
    "GET /admin/users/:userId",
    { ...MODERATORS_ONLY, dashboardModerator: "200" },
    { path: (world) => `/admin/users/${world.ids.target}` },
  ),
  account(
    "GET /admin/users/:userId/events",
    { ...MODERATORS_ONLY, dashboardModerator: "200" },
    { path: (world) => `/admin/users/${world.ids.target}/events` },
  ),
  account("GET /admin/events", { ...MODERATORS_ONLY, dashboardModerator: "200" }),
  platform("GET /admin/events/:eventId", undefined, "200"),
  platform("GET /admin/events/:eventId/members", undefined, "200"),
  account("GET /admin/audit-log", { ...MODERATORS_ONLY, dashboardModerator: "200" }),
  account("GET /admin/reports", { ...MODERATORS_ONLY, dashboardModerator: "200" }),
  platformReport("GET /admin/reports/:reportId"),
  platformReport("GET /admin/reports/:reportId/evidence", undefined, {
    dashboardModerator: "403 EVIDENCE_REPORT_CLOSED",
  }),
  platformReport(
    "PATCH /admin/reports/:reportId",
    () => ({ action: "DISMISS", shown: { loss: NO_LOSS, newestTargetReportAt: inDays(0) } }),
    {
      dashboardModerator: "409 REPORT_ALREADY_RESOLVED",
    },
  ),
  platformReport(
    "PUT /admin/reports/:reportId/hold",
    () => ({
      until: inDays(30),
      reason: "LEGAL",
      shown: { status: "OPEN", holdUntil: null, holdReason: null, authorityReportedAt: null },
    }),
    // Deleting the event closed the report, and the page still showed it open.
    { dashboardModerator: "409 CHANGED_SINCE_SHOWN" },
  ),
  event(
    "DELETE /admin/reports/:reportId/hold",
    { ...MODERATORS_ONLY, dashboardModerator: "200" },
    {
      path: ({ reports }) => {
        const shown = { status: "OPEN", holdUntil: HELD_UNTIL.toISOString(), holdReason: "LEGAL" };
        return `/admin/reports/${reports.member}/hold?${new URLSearchParams(shown).toString()}`;
      },
      // Deleting the event closed the report, and the page still showed it open.
      when: { deleted: { dashboardModerator: "409 CHANGED_SINCE_SHOWN" } },
    },
  ),
  platformReport("PUT /admin/reports/:reportId/authority-report", () => ({
    reference: "CT-1",
    shown: { authorityReference: null, authorityReportedAt: null },
  })),
  platform("POST /admin/events/:eventId/lift-review", ({ shown: { underReviewAt } }) => ({
    shown: { underReviewAt, loss: NO_LOSS },
  })),
  platform("POST /admin/events/:eventId/suspend"),
  platform("POST /admin/events/:eventId/restore", ({ shown, reportedAt }) => ({
    shown: { ...shown, loss: NO_LOSS, newestEventReportAt: reportedAt },
  })),
  platform("PATCH /admin/events/:eventId", () => ({ title: "Edited", shown: { title: "Matrix party" } })),
  event(
    "DELETE /admin/events/:eventId/cover",
    { ...MODERATORS_ONLY, dashboardModerator: "204" },
    {
      path: ({ eventId, coverVersion }) => `/admin/events/${eventId}/cover?coverVersion=${coverVersion}`,
      when: { deleted: { dashboardModerator: "404 NOT_FOUND" } },
    },
  ),
  platform("DELETE /admin/events/:eventId"),
  account(
    "POST /admin/users/:userId/suspend",
    { ...MODERATORS_ONLY, dashboardModerator: "204" },
    { path: (world) => `/admin/users/${world.ids.target}/suspend` },
  ),
  account(
    "POST /admin/users/:userId/unsuspend",
    { ...MODERATORS_ONLY, dashboardModerator: "204" },
    {
      path: (world) => `/admin/users/${world.ids.suspended}/unsuspend`,
      body: ({ accountsSuspendedAt }) => ({ shown: { suspendedAt: accountsSuspendedAt } }),
    },
  ),
  account(
    "GET /admin/users/:userId/picture",
    { ...MODERATORS_ONLY, dashboardModerator: "200" },
    { path: ({ ids, pictureVersion }) => `/admin/users/${ids.target}/picture?pictureVersion=${pictureVersion}` },
  ),
  account(
    "DELETE /admin/users/:userId/picture",
    { ...MODERATORS_ONLY, dashboardModerator: "204" },
    { path: ({ ids, pictureVersion }) => `/admin/users/${ids.target}/picture?pictureVersion=${pictureVersion}` },
  ),
  account(
    "DELETE /admin/users/:userId",
    { ...MODERATORS_ONLY, dashboardModerator: "204" },
    { path: (world) => `/admin/users/${world.ids.target}?photos=KEEP` },
  ),
];
