// @vitest-environment node
import { refresh } from "next/cache";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decideReport } from "@/features/reports/actions";
import { getAdminMe } from "@/lib/api/admin-me";
import { ApiError } from "@/lib/api/api-error";
import { getReport, resolveReport, type Report } from "@/lib/api/reports";
import { sampleReport } from "@/testing/sample-report";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/lib/api/admin-me", () => ({ getAdminMe: vi.fn() }));
vi.mock("@/lib/api/reports", async (original) => ({
  ...(await original<typeof import("@/lib/api/reports")>()),
  getReport: vi.fn(),
  resolveReport: vi.fn(),
}));

const ME = "d0000000-0000-4000-8000-000000000001";
const { id: reportId } = sampleReport();
const refusal = (code: string, status: number) => new ApiError({ code, status });
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const closed = (changes: Partial<Report> = {}) =>
  vi.mocked(getReport).mockResolvedValue(
    sampleReport({
      status: "ACTIONED",
      closedReason: "PHOTO_REMOVED",
      closedByRole: "PLATFORM",
      resolvedById: ME,
      resolvedAt: ago(0),
      ...changes,
    }),
  );

beforeEach(() => {
  vi.mocked(getAdminMe).mockResolvedValue({ id: ME, name: "Dana Okafor", username: "dana", role: "MODERATOR" });
  vi.mocked(resolveReport).mockRejectedValue(refusal("REPORT_ALREADY_RESOLVED", 409));
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("a decision on a report that is closed already", () => {
  it.each([
    [{ action: "REMOVE_PHOTO" }, { closedReason: "PHOTO_REMOVED", resolvedAt: ago(600) }],
    [
      { action: "DISMISS", shown: { loss: null, newestTargetReportAt: null } },
      { status: "DISMISSED", closedReason: "DISMISSED" },
    ],
    [{ action: "UPHOLD" }, { closedReason: "EVENT_SUSPENDED", resolvedAt: ago(600) }],
    [{ action: "UPHOLD" }, { closedReason: "ACCOUNT_DELETED", resolvedAt: ago(600) }],
  ] as const)("worked when this person closed it with the same $action", async (verdict, changes) => {
    closed(changes);
    await expect(decideReport({ reportId, ...verdict })).resolves.toBeNull();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("worked for a member's photos only a moment ago, because the report doesn't say what became of them", async () => {
    const remove = (photos: "KEEP" | "DELETE") => decideReport({ reportId, action: "REMOVE_MEMBER", photos });
    closed({ closedReason: "MEMBER_REMOVED" });
    await expect(remove("DELETE")).resolves.toBeNull();
    closed({ closedReason: "MEMBER_REMOVED", resolvedAt: ago(5) });
    await expect(remove("KEEP")).resolves.toBeNull();
    await expect(remove("DELETE")).resolves.toEqual({
      message: "This report is closed already. Upheld by you. The member was removed from the event. Reload to see it.",
      next: "reload",
    });
  });

  it.each([
    [{ resolvedById: "a0000000-0000-4000-8000-000000000009" }, "Photo removed by a moderator."],
    [{ resolvedById: null }, "Photo removed by a moderator."],
    [{ closedReason: "DISMISSED" }, "Dismissed by you."],
    [{ closedByRole: "ORGANIZER" }, "Photo removed by an organizer."],
    [{ closedReason: "PHOTO_DELETED", closedByRole: "SYSTEM", resolvedById: null }, "The photo was deleted before"],
  ] as const)("says how it closed otherwise, and names nobody: %j", async (changes, how) => {
    closed(changes);
    const answer = await decideReport({ reportId, action: "REMOVE_PHOTO" });
    expect(answer).toMatchObject({
      next: "reload",
      message: expect.stringContaining(`closed already. ${how}`) as string,
    });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("tells a moderator nothing about a report that has become about them", async () => {
    vi.mocked(getReport).mockRejectedValue(refusal("CANNOT_HANDLE_OWN_REPORT", 403));
    const answer = await decideReport({ reportId, action: "REMOVE_PHOTO" });
    expect(answer!.message).toContain("This is about you.");
    expect(answer!.message).not.toMatch(/closed|removed|dismissed/i);
  });

  it("doesn't guess from a report that is newer than this dashboard", async () => {
    vi.mocked(getReport).mockResolvedValue({ isPartial: true, id: reportId, status: "UNKNOWN", queue: "PLATFORM" });
    const answer = await decideReport({ reportId, action: "REMOVE_PHOTO" });
    expect(answer!.message).toBe("This report is closed already. Reload to see how.");
  });

  it.each([
    ["the report", () => vi.mocked(getReport).mockRejectedValue(refusal("UNREACHABLE", 0))],
    ["who this is", () => (closed(), vi.mocked(getAdminMe).mockRejectedValue(refusal("UNREACHABLE", 0)))],
  ])("doesn't guess when %s can't be read", async (_name, arrange) => {
    arrange();
    await expect(decideReport({ reportId, action: "REMOVE_PHOTO" })).resolves.toEqual({
      message: "This report is closed already. Reload to see how.",
      next: "reload",
    });
  });
});
