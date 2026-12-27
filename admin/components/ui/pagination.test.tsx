import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Pagination } from "@/components/ui/pagination";
import { firstPage, type ListPage, writePage } from "@/lib/list-page";

afterEach(cleanup);

const hrefOf = (page: ListPage) => {
  const params = new URLSearchParams({ tab: "closed" });
  writePage(params, page);
  return `/things?${params}`;
};

const show = (page: ListPage, nextCursor: string | null, count = 50) =>
  render(
    <Pagination
      label="Thing Pages"
      page={page}
      nextCursor={nextCursor}
      count={count}
      nouns={["thing", "things"]}
      hrefOf={hrefOf}
    />,
  );

const addresses = () =>
  Object.fromEntries(screen.queryAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]));

describe("Pagination", () => {
  it("only says how much there is when it is all on one page", () => {
    show(firstPage, null, 1);
    expect(screen.getByText("1 thing")).toBeTruthy();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("adds nothing under an empty list", () => {
    expect(show(firstPage, null, 0).container.textContent).toBe("");
  });

  it("leads on from the first page", () => {
    show(firstPage, "c2");
    expect(screen.getByRole("navigation", { name: "Thing Pages" }).textContent).toContain("Page 1, 50 things");
    expect(addresses()).toEqual({ Next: "/things?tab=closed&page=2&after=c2" });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Previous" }).disabled).toBe(true);
  });

  it("leads both ways from the middle, and keeps the filters", () => {
    show({ number: 3, cursors: ["c2", "c3"] }, "c4");
    expect(addresses()).toEqual({
      "First Page": "/things?tab=closed",
      Previous: "/things?tab=closed&page=2&after=c2",
      Next: "/things?tab=closed&page=4&after=c2&after=c3&after=c4",
    });
  });

  it("leads back from the last page", () => {
    show({ number: 2, cursors: ["c2"] }, null);
    expect(addresses()).toEqual({ Previous: "/things?tab=closed" });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Next" }).disabled).toBe(true);
  });

  it("offers the first page when the one before is forgotten", () => {
    show({ number: 40, cursors: ["c40"] }, null);
    expect(addresses()).toEqual({ "First Page": "/things?tab=closed" });
  });
});
