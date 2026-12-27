import { describe, expect, it } from "vitest";
import type {
  AdminAuditLogControllerListData as ListAuditLog,
  PlatformModerationControllerGetReportData as GetReport,
  PlatformModerationControllerListReportsData as ListReports,
} from "@/lib/api/generated";
import { apiPath } from "@/lib/api/path";

const report = (reportId: string) =>
  apiPath<GetReport>({ url: "/api/v2/admin/reports/{reportId}", path: { reportId } });

describe("apiPath", () => {
  it("puts the id in the address", () => {
    expect(report("7c1e0000-0000-4000-8000-00000000a94f")).toBe(
      "/api/v2/admin/reports/7c1e0000-0000-4000-8000-00000000a94f",
    );
  });

  it.each(["..", "", "a/b", "a%2Fb", "a?b", "a.b"])("refuses %j as an id, which could reach another route", (id) => {
    expect(() => report(id)).toThrow("Not an id: reportId");
  });

  it("adds the filters that are set, encoded", () => {
    const url = "/api/v2/admin/reports";
    expect(apiPath<ListReports>({ url, query: { status: ["OPEN"], cursor: "a&b=c", eventId: undefined } })).toBe(
      "/api/v2/admin/reports?status=OPEN&cursor=a%26b%3Dc",
    );
    expect(apiPath<ListReports>({ url, query: {} })).toBe(url);
  });

  it("adds a filter once for each of its values", () => {
    const url = "/api/v2/admin/audit-log";
    expect(apiPath<ListAuditLog>({ url, query: { action: ["EVENT_SUSPENDED", "EVENT_DELETED"] } })).toBe(
      `${url}?action=EVENT_SUSPENDED&action=EVENT_DELETED`,
    );
  });
});
