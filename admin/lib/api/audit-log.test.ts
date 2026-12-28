// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listAuditLog } from "@/lib/api/audit-log";
import { sampleAuditEntry } from "@/testing/sample-audit-entry";

vi.mock("@/lib/auth/auth0", () => ({ getAccessToken: async () => "token" }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ EVERGLOW_API_URL: "https://api.example.com" }) }));

const fetchMock = vi.fn<typeof fetch>();
const answer = (data: unknown) => fetchMock.mockResolvedValue(Response.json({ data, meta: {} }));

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("listAuditLog", () => {
  it("asks with the filters and returns the page", async () => {
    const page = { items: [sampleAuditEntry()], nextCursor: "next" };
    answer(page);
    await expect(listAuditLog({ action: ["REPORT_VIEWED"], cursor: "abc" })).resolves.toEqual(page);
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      "https://api.example.com/api/v2/admin/audit-log?action=REPORT_VIEWED&cursor=abc",
    );
  });

  it("still lists an action, a reason and a hold that are newer than this dashboard", async () => {
    const entry = sampleAuditEntry();
    answer({
      items: [
        {
          ...entry,
          action: "NEW",
          report: { ...entry.report, reason: "NEW" },
          details: { holdReason: "NEW", closedReason: "NEW", more: 1 },
        },
      ],
      nextCursor: null,
    });
    await expect(listAuditLog({})).resolves.toMatchObject({
      items: [
        {
          action: "UNKNOWN",
          report: { reason: "UNKNOWN" },
          details: { holdReason: "UNKNOWN", closedReason: "UNKNOWN" },
        },
      ],
    });
  });
});
