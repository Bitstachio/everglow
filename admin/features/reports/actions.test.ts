// @vitest-environment node
import { refresh } from "next/cache";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decideReport, holdReport, recordReferral, releaseReport } from "@/features/reports/actions";
import { getAccessToken } from "@/lib/auth/auth0";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/lib/auth/auth0", () => ({ getAccessToken: vi.fn() }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ EVERGLOW_API_URL: "https://api.example.com" }) }));

const ID = "7c1e0000-0000-4000-8000-00000000a94f";
const dismissal = { reportId: ID, action: "DISMISS", shown: { loss: null, newestTargetReportAt: null } } as const;
const AT = "2027-03-01T23:59:59.999Z";
const REPORTED_AT = "2026-12-20T09:00:00.000Z";
const held = { status: "OPEN", holdUntil: AT, holdReason: "LEGAL", authorityReportedAt: null } as const;
const noNumber = { authorityReference: null, authorityReportedAt: null };
const address = (date: string) => encodeURIComponent(date);
const fetchMock = vi.fn<typeof fetch>();
const log = vi.spyOn(console, "error").mockImplementation(() => {});
const refuse = (status: number, code: string) => fetchMock.mockResolvedValue(Response.json({ code }, { status }));

const sent = () => {
  const [url, init] = fetchMock.mock.calls[0]!;
  return { url: String(url), method: init!.method, body: init!.body && (JSON.parse(String(init!.body)) as unknown) };
};

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(getAccessToken).mockResolvedValue("token");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  fetchMock.mockReset();
});

describe("the decisions", () => {
  it("sends a verdict, then shows the page as it is now", async () => {
    // A success with a body this dashboard can't read is still a success.
    fetchMock.mockResolvedValue(new Response("not what the spec says"));
    await expect(decideReport({ reportId: ID, action: "REMOVE_MEMBER", photos: "DELETE" })).resolves.toBeNull();
    expect(sent()).toEqual({
      url: `https://api.example.com/api/v2/admin/reports/${ID}`,
      method: "PATCH",
      body: { action: "REMOVE_MEMBER", photos: "DELETE" },
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    { loss: { photos: 12, event: false }, newestTargetReportAt: "2026-12-20T09:00:00.123Z" },
    { loss: { photos: 0, event: true }, newestTargetReportAt: "2026-12-20T09:00:00.123Z" },
    { loss: null, newestTargetReportAt: null },
  ])("dismisses with what the page said goes with it: %j", async (shown) => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    await expect(decideReport({ ...dismissal, shown })).resolves.toBeNull();
    expect(sent().body).toEqual({ action: "DISMISS", shown });
  });

  it.each([
    [
      "releases the hold that the page showed",
      () => releaseReport({ reportId: ID, shown: { ...held, authorityReportedAt: REPORTED_AT } }),
      "DELETE",
      `reports/${ID}/hold?status=OPEN&holdUntil=${address(AT)}&holdReason=LEGAL&authorityReportedAt=${address(REPORTED_AT)}`,
      undefined,
    ],
    [
      "leaves out a report to the authorities that there wasn't",
      () => releaseReport({ reportId: ID, shown: held }),
      "DELETE",
      `reports/${ID}/hold?status=OPEN&holdUntil=${address(AT)}&holdReason=LEGAL`,
      undefined,
    ],
    [
      "sets a hold",
      () => holdReport({ reportId: ID, until: AT, reason: "LEGAL", shown: held }),
      "PUT",
      `reports/${ID}/hold`,
      { until: AT, reason: "LEGAL", shown: held },
    ],
    [
      "records a report to the authorities, without the spaces around its number",
      () => recordReferral({ reportId: ID, reference: " SAMPLE-1 ", submittedAt: AT, shown: noNumber }),
      "PUT",
      `reports/${ID}/authority-report`,
      { reference: "SAMPLE-1", submittedAt: AT, shown: noNumber },
    ],
  ])("%s", async (_name, act, method, path, body) => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(act()).resolves.toBeNull();
    expect(sent()).toEqual({ url: `https://api.example.com/api/v2/admin/${path}`, method, body });
  });

  it("upholds a report", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    await expect(decideReport({ reportId: ID, action: "UPHOLD" })).resolves.toBeNull();
    expect(sent().body).toEqual({ action: "UPHOLD" });
  });

  it.each([" ", "x".repeat(101)])("refuses %j as a report number", async (reference) => {
    const answer = recordReferral({ reportId: ID, reference, submittedAt: AT, shown: noNumber });
    await expect(answer).resolves.toMatchObject({ next: "stop" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { ...dismissal, reportId: "../users/1" },
    { reportId: ID, action: "DISMISS" },
    { ...dismissal, shown: { loss: { photos: -1, event: false }, newestTargetReportAt: null } },
    { ...dismissal, shown: { loss: null } },
    { ...dismissal, shown: {} },
    { reportId: ID, action: "DELETE_EVERYTHING" },
    { reportId: ID, action: "REMOVE_MEMBER" },
    null,
  ])("sends nothing for %j", async (input) => {
    await expect(decideReport(input as never)).resolves.toMatchObject({ next: "stop" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [409, "REPORT_ALREADY_RESOLVED", "reload", /closed already\. Reload to see how/],
    [422, "LAST_ORGANIZER", "stop", /only organizer/],
    [403, "CANNOT_RESOLVE_OWN_REPORT", "stop", /Another moderator/],
    [403, "OWN_REPORT_WAITS", "stop", /remove anyone from the event it is about\. Another moderator/],
    [429, "RATE_LIMIT_EXCEEDED", "retry", /in a minute/],
    [418, "SOMETHING_NEW", "reload", /didn’t accept this/],
  ])("explains a %i %s, and leaves the page alone", async (status, code, next, message) => {
    refuse(status, code);
    const refusal = await decideReport(dismissal);
    expect(refusal).toMatchObject({ next, message: expect.stringMatching(message) as string });
    // The browser may have sent it twice, and the first one worked.
    expect(refusal!.message).not.toMatch(/nothing was done/);
    expect(refresh).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  const maya = { id: "b0000000-0000-4000-8000-000000000002", name: "Maya Lindqvist", username: "maya.l" };
  const nobody = { ...maya, name: null, username: null };
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000 - 1_000).toISOString();

  it.each([
    [{ at: minutesAgo(5), by: maya, byCaller: false }, "Maya Lindqvist (@maya.l) changed this 5 min ago, after you"],
    [{ at: minutesAgo(0), by: maya, byCaller: true }, "You changed this yourself just now, maybe in another tab"],
    [{ at: minutesAgo(5), by: nobody, byCaller: false }, "Another moderator changed this 5 min ago"],
    [null, "This has changed since you opened the page"],
    [undefined, "This has changed since you opened the page"],
    [{ at: "yesterday" }, "This has changed since you opened the page"],
  ])("says who changed it since the page was opened, if that is certain: %j", async (lastChange, message) => {
    fetchMock.mockResolvedValue(Response.json({ code: "CHANGED_SINCE_SHOWN", lastChange }, { status: 409 }));
    const refusal = await releaseReport({ reportId: ID, shown: held });
    expect(refusal!.next).toBe("reload");
    expect(refusal!.message).toContain(message);
    expect(refusal!.message).toMatch(/ Reload to see how it is now, then decide again\.$/);
    expect(refresh).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("says that there can be a new report when a dismissal would close more than the page showed", async () => {
    fetchMock.mockResolvedValue(Response.json({ code: "CHANGED_SINCE_SHOWN", lastChange: null }, { status: 409 }));
    const refusal = await decideReport(dismissal);
    expect(refusal).toMatchObject({
      next: "reload",
      message: expect.stringMatching(/reported this again, or more/) as string,
    });
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each(["PLATFORM_MODERATOR_ONLY", "ACCOUNT_SUSPENDED"])("takes the page away at once after %s", async (code) => {
    refuse(403, code);
    const refusal = await decideReport(dismissal);
    expect(refusal).toMatchObject({ next: "stop", message: expect.stringMatching(/no longer has access/) as string });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an outage", () => refuse(500, "INTERNAL_ERROR")],
    ["no answer", () => fetchMock.mockRejectedValue(new TypeError("failed"))],
  ])("never says that nothing happened after %s", async (_name, arrange) => {
    arrange();
    const refusal = await decideReport(dismissal);
    expect(refusal).toMatchObject({ next: "reload", message: expect.stringContaining("may or may not") as string });
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0])).not.toContain(ID);
  });
});
