import { Report } from "generated/prisma/client";
import { ReportMapper } from "./report.mapper";

describe("ReportMapper", () => {
  const now = new Date("2026-06-10T12:00:00.000Z");

  const report: Report = {
    id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
    eventId: "66666666-6666-6666-6666-666666666666",
    eventTitle: "Ana & Ben",
    pictureKey: "",
    reporterId: "11111111-1111-1111-1111-111111111111",
    targetType: "PHOTO",
    photoId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
    reportedUserId: "22222222-2222-2222-2222-222222222222",
    reason: "SPAM",
    note: "Keeps posting ads",
    status: "DISMISSED",
    queue: "ORGANIZERS",
    escalationReasons: [],
    escalatedAt: null,
    overdueAlertedAt: null,
    closedReason: "DISMISSED",
    closedByRole: "ORGANIZER",
    resolvedById: "33333333-3333-3333-3333-333333333333",
    resolvedByStaffId: null,
    resolvedAt: now,
    holdUntil: null,
    holdReason: null,
    authorityReference: null,
    authorityReportedAt: null,
    removalDueAt: null,
    removalDueSoonAlertedAt: null,
    removalOverdueAlertedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  describe("toResponseDto", () => {
    it("maps the report fields", () => {
      expect(ReportMapper.toResponseDto(report)).toEqual({
        id: report.id,
        eventId: report.eventId,
        targetType: "PHOTO",
        photoId: report.photoId,
        reportedUserId: report.reportedUserId,
        reason: "SPAM",
        note: report.note,
        status: "DISMISSED",
        queue: "ORGANIZERS",
        resolvedAt: now,
        createdAt: now,
      });
    });

    it("never says who filed the report, nor why or by whom it was closed", () => {
      const closures: Partial<Report>[] = [
        { closedReason: "REPORTER_REMOVED" },
        { status: "ACTIONED", closedReason: "ACCOUNT_SUSPENDED", closedByRole: "PLATFORM" },
      ];

      for (const closure of closures) {
        const dto = ReportMapper.toResponseDto({ ...report, ...closure });

        for (const field of ["reporterId", "closedReason", "closedByRole", "resolvedById"]) {
          expect(dto).not.toHaveProperty(field);
        }
      }
    });
  });

  describe("toListResponseDto", () => {
    it("maps each report and carries the cursor over", () => {
      const result = ReportMapper.toListResponseDto({ items: [report, report], nextCursor: "next" });

      expect(result.items).toHaveLength(2);
      expect(result.items[0]).not.toHaveProperty("reporterId");
      expect(result.nextCursor).toBe("next");
    });
  });
});
