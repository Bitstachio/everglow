import { describe, expect, it } from "vitest";
import { filterOf, isNarrowed, issuesHref, readIssueView, unfiltered, viewParams } from "@/features/work/issue-view";
import { cursorOf } from "@/lib/list-page";

const SAM = "00000000-0000-4000-8000-000000000001";
const CURSOR = Buffer.from(JSON.stringify(["2026-12-21T10:00:00.000Z", SAM])).toString("base64url");
const read = (address: string) =>
  readIssueView(Object.fromEntries(new URL(address, "https://example.com").searchParams.entries()));

describe("the address of a view", () => {
  it.each([
    ["/issues", {}],
    ["/issues?q=save+photos", { search: "save photos" }],
    [`/issues?assignee=${SAM}&project=${SAM}&label=${SAM}`, { assigneeIds: [SAM], projectIds: [SAM], labelIds: [SAM] }],
    [
      "/issues?assignee=none&project=none&priority=urgent",
      { assigneeIds: [null], projectIds: [null], priorities: ["URGENT"] },
    ],
  ])("%s asks the tracker for that, and leads back to itself", (address, filter) => {
    const nothing = Object.fromEntries(Object.keys(filterOf(read("/issues"))).map((key) => [key, undefined]));
    expect(filterOf(read(address))).toEqual({ ...nothing, ...filter });
    expect(issuesHref(read(address))).toBe(address);
    expect(isNarrowed(read(address))).toBe(address !== "/issues");
  });

  it("leaves out what Postgres can't be asked for", () => {
    expect(read("/issues?q=%00").search).toBeNull();
    expect(read("/issues?q=save%00+photos%00").search).toBe("save photos");
  });

  it("keeps the status and the page apart from the filter", () => {
    const address = `/issues?status=in-review&page=2&after=${CURSOR}`;
    const view = read(address);
    expect(view.status).toBe("IN_REVIEW");
    expect(cursorOf(view.page)).toBe(CURSOR);
    expect(isNarrowed(view)).toBe(false);
    expect(issuesHref(view)).toBe(address);
    expect(viewParams(view)).toEqual({ status: "in-review" });
  });

  it("clears the filters and stays in the status", () => {
    const view = read(`/issues?q=photo&assignee=${SAM}&priority=high&status=done&page=2&after=${CURSOR}`);
    expect(issuesHref({ ...view, ...unfiltered })).toBe("/issues?status=done");
  });

  it("ignores what it doesn't know", () => {
    expect(
      read("/issues?q=++&assignee=me&project=1&label=none&priority=constructor&status=IN_REVIEW&after=abc&x=1"),
    ).toEqual(read("/issues"));
    expect(readIssueView({ status: ["done", "todo"], q: ["a", "b"] })).toEqual(read("/issues"));
  });

  it("cuts a search the tracker would refuse", () => {
    expect(read(`/issues?q=${"a".repeat(500)}`).search).toHaveLength(200);
  });

  it("has another address for the board, which shows every status and has no pages", () => {
    const view = readIssueView({ q: "photo", status: "done", page: "2", after: CURSOR }, "board");
    expect(view).toEqual({ ...read("/issues?q=photo"), layout: "board" });
    expect(issuesHref(view)).toBe("/issues/board?q=photo");
  });
});
