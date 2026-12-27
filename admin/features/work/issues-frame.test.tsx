import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readIssueView } from "@/features/work/issue-view";
import { IssuesFrame } from "@/features/work/issues-frame";
import { IssuesLoading } from "@/features/work/issues-loading";

const SAM = "00000000-0000-4000-8000-000000000002";
const CURSOR = Buffer.from(JSON.stringify(["2026-12-21T10:00:00.000Z", SAM])).toString("base64url");
let address = "";
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useSearchParams: () => new URLSearchParams(address),
}));

const viewOf = (query: string, layout?: "board") =>
  readIssueView(Object.fromEntries(new URLSearchParams(query)), layout);
const show = (...view: Parameters<typeof viewOf>) =>
  render(
    <IssuesFrame view={viewOf(...view)} menus={null}>
      Issues
    </IssuesFrame>,
  );
const hrefOf = (name: string) => screen.queryByRole("link", { name })?.getAttribute("href") ?? null;

afterEach(cleanup);

describe("IssuesFrame", () => {
  it("searches within the other filters and from the first page", () => {
    const { container } = show(`assignee=${SAM}&page=2&after=${CURSOR}`);
    const kept = [...container.querySelectorAll<HTMLInputElement>("input[type=hidden]")].map(({ name }) => name);
    expect(kept).toEqual(["assignee"]);
    expect(screen.getByRole("search").getAttribute("action")).toBe("/issues");
  });

  it.each([
    ["status=done", null],
    ["status=done&q=photo", "/issues?status=done"],
  ])("offers to clear the filters of %s: %s", (query, href) => {
    show(query);
    expect(hrefOf("Clear Filters")).toBe(href);
  });

  it("goes to the board and back with the filters, but not with a status or a page", () => {
    show(`assignee=${SAM}&status=done&page=2&after=${CURSOR}`);
    expect(hrefOf("Board")).toBe(`/issues/board?assignee=${SAM}`);
    cleanup();
    show(`assignee=${SAM}&q=photo`, "board");
    expect(hrefOf("List")).toBe(`/issues?q=photo&assignee=${SAM}`);
    expect(screen.getByRole("link", { name: "Board" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("search").getAttribute("action")).toBe("/issues/board");
    expect(hrefOf("Clear Filters")).toBe("/issues/board");
  });
});

describe("IssuesLoading", () => {
  it.each(["list", "board"] as const)(
    "has the header and the search of the %s before the issues are there",
    (layout) => {
      address = "q=photo";
      render(<IssuesLoading layout={layout} />);
      expect(screen.getByRole<HTMLInputElement>("searchbox").defaultValue).toBe("photo");
      expect(hrefOf("New Issue")).toBe("/issues/new");
      expect(screen.getAllByText("Loading Issues")).not.toHaveLength(0);
    },
  );
});
