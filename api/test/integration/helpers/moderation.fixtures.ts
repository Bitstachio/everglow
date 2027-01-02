import {
  PlatformRole,
  Prisma,
  PrismaClient,
  Report,
  ReportEvidence,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { DeepMockProxy } from "jest-mock-extended";
import { Readable } from "node:stream";
import { BlockWithBlockedUser } from "src/moderation/moderation.types";
import { coverVersionOf } from "src/moderation/platform/event-covers";
import { TEST_OTHER_USER_ID, TEST_TARGET_USER_ID } from "./auth.fixtures";
import { TEST_EVENT_ID, buildTargetUserWithDetails } from "./events.fixtures";
import { TEST_PHOTO_ID } from "./photos.fixtures";
import { TEST_NOW, TEST_PROVIDER_SUB, TEST_USER_ID, buildUserWithDetails } from "./users.fixtures";

export const TEST_REPORT_ID = "dddddddd-1111-4222-8333-dddddddddddd";
export const TEST_BLOCK_ID = "b10cb10c-b10c-4b10-8b10-b10cb10cb10c";

/** An OPEN report by the primary test user on the target user's photo. */
export const buildReport = (overrides: Partial<Report> = {}): Report => ({
  id: TEST_REPORT_ID,
  eventId: TEST_EVENT_ID,
  eventTitle: "Test Event",
  pictureKey: "",
  reporterId: TEST_USER_ID,
  targetType: ReportTargetType.PHOTO,
  photoId: TEST_PHOTO_ID,
  reportedUserId: TEST_TARGET_USER_ID,
  reason: ReportReason.SPAM,
  note: null,
  status: ReportStatus.OPEN,
  queue: "ORGANIZERS",
  escalationReasons: [],
  escalatedAt: null,
  overdueAlertedAt: null,
  closedReason: null,
  closedByRole: null,
  resolvedById: null,
  resolvedByStaffId: null,
  resolvedAt: null,
  holdUntil: null,
  holdReason: null,
  authorityReference: null,
  authorityReportedAt: null,
  removalDueAt: null,
  removalDueSoonAlertedAt: null,
  removalOverdueAlertedAt: null,
  createdAt: TEST_NOW,
  updatedAt: TEST_NOW,
  ...overrides,
});

/** A report in the platform's queue with the snapshot of the reported object, as the admin routes read it. */
export const buildReportWithEvidence = (
  reportOverrides: Partial<Report> = {},
  evidenceOverrides: Partial<ReportEvidence> = {},
): Report & { evidence: ReportEvidence } => ({
  ...buildReport({ queue: ReportQueue.PLATFORM, ...reportOverrides }),
  evidence: {
    id: "ev-1",
    reportId: TEST_REPORT_ID,
    objectS3Key: "photos/u/e/p",
    contentType: "image/jpeg",
    sizeBytes: 1024,
    evidenceS3Key: null,
    sha256: null,
    quarantinedAt: null,
    quarantineFailedAt: null,
    subjectUserId: null,
    subjectUsername: "uploader",
    createdAt: new Date(),
    ...evidenceOverrides,
  },
});

/**
 * Lets the primary test user in under /admin, as the staff member with the same
 * id and sign-in. Nobody else is staff.
 */
export const signInAsStaff = (prisma: DeepMockProxy<PrismaClient>, role: PlatformRole = PlatformRole.MODERATOR) => {
  prisma.staff.findFirst.mockImplementation(((args: Prisma.StaffFindFirstArgs) =>
    Promise.resolve(args.where?.id === TEST_USER_ID ? { id: TEST_USER_ID, name: "Test Staff", role } : null)) as never);
  prisma.staff.findUniqueOrThrow.mockResolvedValue({ providerSub: TEST_PROVIDER_SUB } as never);
  prisma.staff.findMany.mockResolvedValue([]);
};

/**
 * signInAsStaff for someone who is a party to nothing: no report is theirs and
 * they organize no event (assertNotOwnCase).
 */
export const asModerator = (prisma: DeepMockProxy<PrismaClient>) => {
  signInAsStaff(prisma);
  prisma.user.findUnique.mockResolvedValue(buildUserWithDetails() as never);
  prisma.report.findMany.mockResolvedValue([]);
  prisma.reportEvidence.findMany.mockResolvedValue([]);
  prisma.eventAccess.findMany.mockResolvedValue([]);
  prisma.reportFormerOrganizer.findMany.mockResolvedValue([]);
};

export const buildMemberReport = (overrides: Partial<Report> = {}): Report =>
  buildReport({ targetType: ReportTargetType.MEMBER, photoId: null, ...overrides });

/** What organizers get: never who filed the report, nor why or by whom it was closed. */
export const expectedReportResponse = (report: Report) => ({
  id: report.id,
  eventId: report.eventId,
  targetType: report.targetType,
  photoId: report.photoId,
  reportedUserId: report.reportedUserId,
  reason: report.reason,
  note: report.note,
  status: report.status,
  queue: report.queue,
  resolvedAt: report.resolvedAt?.toISOString() ?? null,
  createdAt: report.createdAt.toISOString(),
});

/** What the reporter gets back on filing: only what they gave, and the status. */
export const expectedReportReceipt = (report: Report) => ({
  id: report.id,
  targetType: report.targetType,
  reason: report.reason,
  note: report.note,
  status: report.status,
  createdAt: report.createdAt.toISOString(),
});

/** The primary test user's block on the target user. */
export const buildBlock = (overrides: Partial<BlockWithBlockedUser> = {}): BlockWithBlockedUser => ({
  id: TEST_BLOCK_ID,
  blockerId: TEST_USER_ID,
  blockedId: TEST_TARGET_USER_ID,
  createdAt: TEST_NOW,
  blocked: buildTargetUserWithDetails(),
  ...overrides,
});

type AdminRoute = readonly [method: "get" | "post" | "put" | "patch" | "delete", path: string, body?: object];

/** A held report as the page showed it, for its release. */
export const SHOWN_HOLD = { status: "OPEN", holdUntil: "2027-01-01T00:00:00.000Z", holdReason: "LEGAL" };
export const SHOWN_HOLD_QUERY = new URLSearchParams(SHOWN_HOLD).toString();

/** What the page shows of an open report that isn't held. */
export const NOT_HELD = { status: "OPEN", holdUntil: null, holdReason: null, authorityReportedAt: null };

/** What the page shows of a report that never went to the authorities. */
export const NEVER_REPORTED = { authorityReference: null, authorityReportedAt: null };

/** An event under review as the page showed it, with nothing to lose. */
export const SHOWN_EVENT = {
  suspendedAt: null,
  underReviewAt: "2026-10-30T12:00:00.000Z",
  loss: { photos: 0, event: false },
  newestEventReportAt: null,
};
export const SHOWN_REVIEW = { underReviewAt: SHOWN_EVENT.underReviewAt, loss: SHOWN_EVENT.loss };

/** The cover "covers/e/c" as the page tells it from another one. */
export const COVER_VERSION = coverVersionOf("covers/e/c")!;

/** A dismissal of a report whose page warned of no loss, and showed this as its target's newest report. */
export const DISMISS_AS_PLATFORM = {
  action: "DISMISS",
  shown: { loss: SHOWN_EVENT.loss, newestTargetReportAt: "2026-12-01T00:00:00.000Z" },
};

/**
 * Every route of PlatformModerationController, with the path as the controller
 * declares it (after `/admin`) and a body that passes validation. A test
 * compares this table with the controller's route metadata, so a new route
 * cannot skip the guard and param tests that run over it.
 */
export const ADMIN_ROUTES: readonly AdminRoute[] = [
  ["get", "reports"],
  ["get", "reports/:reportId"],
  ["get", "reports/:reportId/evidence"],
  ["patch", "reports/:reportId", DISMISS_AS_PLATFORM],
  [
    "put",
    "reports/:reportId/hold",
    { until: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(), reason: "LEGAL", shown: NOT_HELD },
  ],
  ["delete", `reports/:reportId/hold?${SHOWN_HOLD_QUERY}`],
  ["put", "reports/:reportId/authority-report", { reference: "NCMEC-123", shown: NEVER_REPORTED }],
  ["post", "events/:eventId/lift-review", { shown: SHOWN_REVIEW }],
  ["post", "events/:eventId/suspend"],
  ["post", "events/:eventId/restore", { shown: SHOWN_EVENT }],
  ["patch", "events/:eventId", { title: "Renamed", shown: { title: "Summer BBQ" } }],
  ["delete", `events/:eventId/cover?coverVersion=${COVER_VERSION}`],
  ["delete", "events/:eventId"],
  ["post", "users/:userId/suspend"],
  ["post", "users/:userId/unsuspend", { shown: { suspendedAt: null } }],
  ["delete", "users/:userId?photos=KEEP"],
];

const ADMIN_PATH_IDS: Record<string, string> = {
  reportId: TEST_REPORT_ID,
  eventId: TEST_EVENT_ID,
  userId: TEST_OTHER_USER_ID,
};

/** An ADMIN_ROUTES path with its id filled in: the real one for its kind, or `id` when given. */
export const adminRoutePath = (path: string, id?: string): string =>
  path.replace(/:(reportId|eventId|userId)/, (_placeholder, name: string) => id ?? ADMIN_PATH_IDS[name]);

/** An object stream that sends one chunk and then fails, as S3 does when the connection resets mid-body. */
export const buildFailingEvidenceStream = (chunk: Buffer): Readable => {
  let started = false;
  return new Readable({
    read() {
      if (started) return;
      started = true;
      this.push(chunk);
      // Later than the push, so the chunk is on its way before the failure.
      setImmediate(() => this.destroy(new Error("socket reset")));
    },
  });
};

/** OPEN reports, none of them filed by the moderator who asks. */
export const withOpenReports = (prisma: DeepMockProxy<PrismaClient>, count: number) => {
  prisma.report.count.mockImplementation(((args: { where: object }) =>
    Promise.resolve("AND" in args.where ? 0 : count)) as never);
};
