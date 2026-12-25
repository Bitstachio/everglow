// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getReport, isPartial, listReports } from "@/lib/api/reports";
import { sampleReport } from "@/testing/sample-report";

vi.mock("@/lib/auth/auth0", () => ({ getAccessToken: async () => "token" }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ EVERGLOW_API_URL: "https://api.example.com" }) }));

const fetchMock = vi.fn<typeof fetch>();
const answer = (data: unknown) => fetchMock.mockResolvedValue(Response.json({ data, meta: {} }));
const log = vi.spyOn(console, "error").mockImplementation(() => {});
const asked = () => String(fetchMock.mock.calls[0]![0]);

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  log.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("getReport", () => {
  it("asks for that report and returns it", async () => {
    const report = sampleReport();
    answer(report);
    await expect(getReport(report.id)).resolves.toEqual(report);
    expect(asked()).toBe(`https://api.example.com/api/v2/admin/reports/${report.id}`);
  });

  it("still opens a report whose explanation is newer than this dashboard", async () => {
    answer({ ...sampleReport(), escalationReasons: ["INTIMATE_IMAGE", "SOMETHING_NEW"], closedReason: "ALSO_NEW" });
    await expect(getReport(sampleReport().id)).resolves.toMatchObject({
      escalationReasons: ["INTIMATE_IMAGE", "UNKNOWN"],
      closedReason: "UNKNOWN",
    });
  });

  it("still opens a report that is held or was closed for something newer than this dashboard", async () => {
    answer({ ...sampleReport(), holdReason: "SOMETHING_NEW", closedByRole: "ALSO_NEW" });
    await expect(getReport(sampleReport().id)).resolves.toMatchObject({
      reason: sampleReport().reason,
      holdReason: "UNKNOWN",
      closedByRole: "UNKNOWN",
    });
  });

  it("never takes a missing loss for none", async () => {
    answer({ ...sampleReport(), lossIfDismissed: undefined });
    expect(isPartial(await getReport(sampleReport().id))).toBe(true);
  });

  it("opens a report with and without the older name for its loss", async () => {
    for (const older of [{ photosDeletedIfDismissed: 3 }, {}]) {
      answer({ ...sampleReport(), ...older });
      expect(isPartial(await getReport(sampleReport().id))).toBe(false);
    }
  });

  it.each(["reason", "status", "targetType", "queue"])("says so when it doesn't know the %s", async (field) => {
    answer({ ...sampleReport(), [field]: "SOMETHING_NEW" });
    const report = await getReport(sampleReport().id);
    const { id, eventTitle, dueAt, removalDueAt } = sampleReport();
    expect(report).toMatchObject({ isPartial: true, id, eventTitle, dueAt, removalDueAt });
    expect(report).not.toHaveProperty("reason");
    expect(report).not.toHaveProperty("targetType");
    expect(log).toHaveBeenCalledExactlyOnceWith(
      `Everglow sent a report that this dashboard can't read all of: ${field}`,
    );
  });

  it("refuses an answer that isn't a report", async () => {
    answer({ ...sampleReport(), id: "not an id" });
    await expect(getReport(sampleReport().id)).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });
});

describe("listReports", () => {
  it("reads each report by itself, so one that can't be read fully doesn't shut the list", async () => {
    const [first, last] = [sampleReport(), sampleReport({ id: "7c1e0000-0000-4000-8000-000000000003" })];
    const partial = {
      ...sampleReport({ id: "7c1e0000-0000-4000-8000-000000000002" }),
      reason: "NEW",
      eventTitle: null,
    };
    answer({ items: [first, partial, last], aboutCaller: [], nextCursor: null });

    const { items } = await listReports({});
    expect(items.map(({ id }) => id)).toEqual([first.id, partial.id, last.id]);
    expect(items.map(isPartial)).toEqual([false, true, false]);
    // Not null: what can't be read must not look like what isn't there.
    expect(items[1]).toMatchObject({ eventTitle: undefined, dueAt: partial.dueAt });
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "Everglow sent a report that this dashboard can't read all of: reason, eventTitle",
    );
  });

  it("still says that a report is about the person looking when its status is new", async () => {
    const about = {
      id: sampleReport().id,
      status: "NEW",
      createdAt: sampleReport().createdAt,
      removalDueAt: null,
    };
    answer({ items: [], aboutCaller: [about], nextCursor: null });
    await expect(listReports({})).resolves.toMatchObject({ aboutCaller: [{ status: "UNKNOWN" }] });
  });

  it("asks with the filters and returns the page", async () => {
    const page = { items: [], aboutCaller: [], nextCursor: "next" };
    answer(page);
    await expect(
      listReports({ queue: ["ORGANIZERS"], status: ["ACTIONED", "DISMISSED"], cursor: "abc" }),
    ).resolves.toEqual(page);
    expect(asked()).toBe(
      "https://api.example.com/api/v2/admin/reports?queue=ORGANIZERS&status=ACTIONED&status=DISMISSED&cursor=abc",
    );
  });
});
