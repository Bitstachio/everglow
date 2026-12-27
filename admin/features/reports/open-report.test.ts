import { describe, expect, it, vi } from "vitest";
import { openReport } from "@/features/reports/open-report";
import { ApiError } from "@/lib/api/api-error";
import { getReport } from "@/lib/api/reports";
import { sampleReport } from "@/testing/sample-report";

vi.mock("@/lib/api/reports", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/reports")>()),
  getReport: vi.fn(),
}));

const refuse = (status: number, code: string) => vi.mocked(getReport).mockRejectedValue(new ApiError({ status, code }));

describe("openReport", () => {
  it("sets a report apart that can't be read fully, so nothing takes it for one to decide", async () => {
    const partial = { isPartial: true, id: sampleReport().id, status: "UNKNOWN", queue: "PLATFORM" } as const;
    vi.mocked(getReport).mockResolvedValue(partial);
    await expect(openReport("id")).resolves.toEqual({ status: "partial", report: partial });
  });

  it("returns the report", async () => {
    vi.mocked(getReport).mockResolvedValue(sampleReport());
    await expect(openReport("id")).resolves.toEqual({ status: "open-to-you", report: sampleReport() });
  });

  it.each([
    [403, "CANNOT_HANDLE_OWN_REPORT", "about-you"],
    [404, "NOT_FOUND", "not-found"],
  ])("answers a %i %s with %s", async (status, code, expected) => {
    refuse(status, code);
    await expect(openReport("id")).resolves.toEqual({ status: expected });
  });

  it.each([
    [404, "UNEXPECTED_RESPONSE"],
    [403, "PLATFORM_MODERATOR_ONLY"],
    [500, "INTERNAL_ERROR"],
  ])("never passes a %i %s off as a missing report", async (status, code) => {
    refuse(status, code);
    await expect(openReport("id")).rejects.toMatchObject({ code });
  });
});
