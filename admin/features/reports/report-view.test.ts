import { describe, expect, it } from "vitest";
import {
  isFiltered,
  keptBySearch,
  type ReportView,
  readView,
  viewFilters,
  viewHref,
  withoutFilters,
} from "@/features/reports/report-view";
import { firstPage } from "@/lib/list-page";

const EVENT = "e0000000-0000-4000-8000-000000000001";
const PERSON = "a0000000-0000-4000-8000-000000000001";
const read = (address: string) =>
  readView(Object.fromEntries(new URL(address, "https://example.com").searchParams.entries()));

const open = { queue: ["PLATFORM"], status: ["OPEN"], sort: "TIME_LEFT" };
const closed = {
  queue: ["PLATFORM", "ORGANIZERS"],
  status: ["ACTIONED", "DISMISSED", "TARGET_GONE"],
  sort: "RECENTLY_CLOSED",
};

describe("the address of a view", () => {
  it.each([
    ["/reports", open],
    ["/reports?sort=oldest", { ...open, sort: "OLDEST" }],
    ["/reports?tab=organizers", { ...open, queue: ["ORGANIZERS"] }],
    ["/reports?tab=closed", closed],
    [`/reports?about=${PERSON}`, { ...open, subjectUserId: PERSON }],
    [`/reports?tab=closed&by=${PERSON}`, { ...closed, reporterId: PERSON }],
    [
      "/reports?tab=closed&outcome=no-verdict&queue=organizers",
      { ...closed, queue: ["ORGANIZERS"], status: ["TARGET_GONE"] },
    ],
    [
      `/reports?q=lake+weekend&reason=non-consensual-intimate-image&event=${EVENT}&page=2&after=abc%3D`,
      {
        ...open,
        search: "lake weekend",
        reason: ["NON_CONSENSUAL_INTIMATE_IMAGE"],
        eventId: EVENT,
        cursor: "abc=",
      },
    ],
  ])("%s asks the API for that, and leads back to itself", (address, filters) => {
    expect(viewFilters(read(address))).toEqual(filters);
    expect(viewHref(read(address))).toBe(address);
  });

  it("ignores what it doesn't know", () => {
    const unknown = `tab=all&reason=x&outcome=x&queue=y&sort=z&event=${"9".repeat(36)}&about=me&by=me&after=${"c".repeat(256)}`;
    expect(read(`/reports?${unknown}`)).toEqual(read("/reports"));
    expect(readView({ tab: ["closed", "organizers"] })).toEqual(read("/reports"));
  });

  it("ignores what belongs to another tab, which the API would refuse", () => {
    expect(read("/reports?outcome=upheld&queue=organizers")).toEqual(read("/reports"));
    expect(read("/reports?tab=closed&sort=oldest")).toEqual(read("/reports?tab=closed"));
  });

  it("doesn't ask for what no report can match", () => {
    expect(viewFilters(read(`/reports?q=${"x".repeat(256)}`))).toBeNull();
  });
});

describe("changing a view", () => {
  const view: ReportView = read("/reports?tab=closed&q=lake&reason=spam&outcome=upheld&page=2&after=abc");

  it("takes the search and the reason to another tab, and leaves the rest behind", () => {
    expect(viewHref({ ...view, tab: "platform", page: firstPage })).toBe("/reports?q=lake&reason=spam");
  });

  it("starts a new search at the first page, with the other filters", () => {
    expect(keptBySearch(view)).toEqual({ tab: "closed", reason: "spam", outcome: "upheld" });
  });

  it("clears the filters and stays in the tab and its order", () => {
    expect(viewHref(withoutFilters(view))).toBe("/reports?tab=closed");
    expect(viewHref(withoutFilters(read("/reports?q=lake&sort=oldest")))).toBe("/reports?sort=oldest");
    expect(isFiltered(view)).toBe(true);
    expect(isFiltered(read(`/reports?about=${PERSON}`))).toBe(true);
    expect(isFiltered(read("/reports?sort=oldest"))).toBe(false);
  });
});
