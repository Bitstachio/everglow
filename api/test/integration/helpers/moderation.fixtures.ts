import {
  PrismaClient,
  Report,
  ReportEvidence,
  ReportQueue,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "generated/prisma/client";
import { DeepMockProxy } from "jest-mock-extended";
import { BlockWithBlockedUser } from "src/moderation/moderation.types";
import { TEST_TARGET_USER_ID } from "./auth.fixtures";
import { TEST_EVENT_ID, buildTargetUserWithDetails } from "./events.fixtures";
import { TEST_PHOTO_ID } from "./photos.fixtures";
import { TEST_NOW, TEST_USER_ID, buildUserWithDetails } from "./users.fixtures";

export const TEST_REPORT_ID = "dddddddd-1111-4222-8333-dddddddddddd";
export const TEST_BLOCK_ID = "b10cb10c-b10c-4b10-8b10-b10cb10cb10c";

/** An OPEN report by the primary test user on the target user's photo. */
export const buildReport = (overrides: Partial<Report> = {}): Report => ({
  id: TEST_REPORT_ID,
  eventId: TEST_EVENT_ID,
  eventTitle: "Test Event",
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

/** Makes the primary test user a platform moderator, for the routes behind PlatformModeratorGuard. */
export const asModerator = (prisma: DeepMockProxy<PrismaClient>) =>
  prisma.user.findUnique.mockResolvedValue({ ...buildUserWithDetails(), platformRole: "MODERATOR" } as never);

export const buildMemberReport = (overrides: Partial<Report> = {}): Report =>
  buildReport({ targetType: ReportTargetType.MEMBER, photoId: null, ...overrides });

/** The response never carries `reporterId`. */
export const expectedReportResponse = (report: Report) => ({
  id: report.id,
  eventId: report.eventId,
  eventTitle: report.eventTitle,
  targetType: report.targetType,
  photoId: report.photoId,
  reportedUserId: report.reportedUserId,
  reason: report.reason,
  note: report.note,
  status: report.status,
  queue: report.queue,
  closedReason: report.closedReason,
  closedByRole: report.closedByRole,
  resolvedById: report.resolvedById,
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
