import { ReportEvidence } from "generated/prisma/client";
import { ReportMapper } from "../mappers/report.mapper";
import { PlatformReportMapper, ReportWithEvidence } from "./platform-report.mapper";

describe("PlatformReportMapper", () => {
  const nowOfEvent = {
    lossIfDismissed: null,
    newestTargetReportAt: null,
    eventHasAnotherCover: false,
    memberHasAnotherPicture: null,
  };
  const now = new Date("2026-06-10T12:00:00.000Z");
  const reportId = "dddddddd-dddd-dddd-dddd-dddddddddddd";
  const uploaderId = "22222222-2222-2222-2222-222222222222";
  const moderatorId = "99999999-9999-9999-9999-999999999999";
  const objectS3Key = `photos/${uploaderId}/66666666-6666-6666-6666-666666666666/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb`;

  const evidence = (overrides: Partial<ReportEvidence> = {}): ReportEvidence => ({
    id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
    reportId,
    objectS3Key,
    contentType: "image/jpeg",
    sizeBytes: 2048,
    evidenceS3Key: null,
    sha256: null,
    quarantinedAt: null,
    quarantineFailedAt: null,
    subjectUserId: uploaderId,
    subjectUsername: "uploader",
    createdAt: now,
    ...overrides,
  });

  const report = (overrides: Partial<ReportWithEvidence> = {}): ReportWithEvidence => ({
    id: reportId,
    eventId: "66666666-6666-6666-6666-666666666666",
    eventTitle: "Ana & Ben",
    pictureKey: "",
    reporterId: "11111111-1111-1111-1111-111111111111",
    targetType: "PHOTO",
    photoId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
    reportedUserId: uploaderId,
    reason: "NON_CONSENSUAL_INTIMATE_IMAGE",
    note: null,
    status: "OPEN",
    queue: "PLATFORM",
    escalationReasons: ["SEVERE_REASON"],
    escalatedAt: now,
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
    removalDueAt: new Date("2026-06-12T12:00:00.000Z"),
    removalDueSoonAlertedAt: null,
    removalOverdueAlertedAt: null,
    createdAt: now,
    updatedAt: now,
    evidence: evidence(),
    ...overrides,
  });

  it("maps a report with no evidence row to evidence: null", () => {
    const dto = PlatformReportMapper.toListItemDto(report({ targetType: "MEMBER", photoId: null, evidence: null }));

    expect(dto.evidence).toBeNull();
    expect(dto.reporterId).toBe("11111111-1111-1111-1111-111111111111");
  });

  it("marks evidence quarantined once there is a copy, and never returns either object key", () => {
    const evidenceS3Key = `evidence/${reportId}/${objectS3Key}`;
    const sha256 = "a".repeat(64);

    const live = PlatformReportMapper.toResponseDto(report(), nowOfEvent);
    const copied = PlatformReportMapper.toResponseDto(
      report({ evidence: evidence({ evidenceS3Key, sha256, quarantinedAt: now }) }),
      nowOfEvent,
    );

    expect(live.evidence).toEqual({
      quarantined: false,
      sha256: null,
      contentType: "image/jpeg",
      sizeBytes: 2048,
      subjectUserId: uploaderId,
      subjectUsername: "uploader",
    });
    expect(copied.evidence).toEqual({ ...live.evidence, quarantined: true, sha256 });
    // The copy's key contains the original's, so one check covers both.
    for (const dto of [live, copied]) {
      expect(JSON.stringify(dto)).not.toContain(objectS3Key);
    }
  });

  it("shows the platform how and by whom a report was closed, which organizers are not sent", () => {
    const closure = {
      closedReason: "PHOTO_REMOVED",
      closedByRole: "PLATFORM",
      resolvedById: moderatorId,
    } as const;
    const closed = report({ ...closure, status: "ACTIONED", resolvedAt: now });

    expect(PlatformReportMapper.toListItemDto(closed)).toMatchObject({ ...closure, eventTitle: "Ana & Ben" });
    expect(PlatformReportMapper.toResponseDto(closed, nowOfEvent)).toMatchObject({
      ...closure,
      eventTitle: "Ana & Ben",
    });
    for (const field of Object.keys(closure)) {
      expect(ReportMapper.toResponseDto(closed)).not.toHaveProperty(field);
    }
  });

  it("gives a moderator only the id, status and age of a report about them, and no deadline", () => {
    const page = PlatformReportMapper.toListResponseDto({
      items: [],
      aboutCaller: [report({ note: "Look at this" })],
      nextCursor: null,
    });

    expect(page.aboutCaller).toEqual([
      {
        id: reportId,
        status: "OPEN",
        createdAt: now,
        removalDueAt: null,
        waitsForAnotherModerator: true,
      },
    ]);
  });
});
