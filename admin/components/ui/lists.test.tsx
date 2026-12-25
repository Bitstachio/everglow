import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SearchField } from "@/components/ui/search-field";
import { TabLinks } from "@/components/ui/tab-links";
import { Cell, RowHeader, Table, TableRow, TableSkeleton } from "@/components/ui/table";

afterEach(cleanup);

const columns = [
  { label: "Report", width: "w-1/2" },
  { label: "Time Left", width: "w-1/2", align: "right" as const },
];

describe("Table", () => {
  it("names itself, its columns and its rows, and can be scrolled with the keyboard", () => {
    render(
      <Table label="Reports" columns={columns} minWidth="min-w-100">
        <TableRow>
          <RowHeader>Photo by @sam</RowHeader>
          <Cell align="right">9h</Cell>
        </TableRow>
      </Table>,
    );
    expect(screen.getByRole("region", { name: "Reports" }).tabIndex).toBe(0);
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Report", "Time Left"]);
    const row = screen.getByRole("row", { name: /Photo by @sam/ });
    expect(within(row).getByRole("rowheader").textContent).toBe("Photo by @sam");
  });

  it("shows its columns while it loads, but only says that it is loading", () => {
    render(<TableSkeleton label="Reports" columns={columns} minWidth="min-w-100" />);
    expect(within(screen.getByRole("status")).getByText("Loading Reports")).toBeTruthy();
    expect(screen.getByText("Time Left").closest("[aria-hidden=true]")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("TabLinks", () => {
  it("marks the view you are on", () => {
    const items = [
      { label: "Open", href: "/reports", current: true },
      { label: "Closed", href: "/reports?queue=closed", current: false },
    ];
    render(<TabLinks label="Queue" items={items} />);
    expect(screen.getByRole("link", { current: "page" }).textContent).toBe("Open");
    expect(screen.getByRole("link", { name: "Closed" }).getAttribute("href")).toBe("/reports?queue=closed");
  });
});

describe("SearchField", () => {
  it("keeps the rest of the address, and may be emptied", () => {
    const { container } = render(
      <SearchField action="/issues" name="q" label="Search" placeholder="Text" keep={{ status: "done" }} />,
    );
    expect(container.querySelector<HTMLInputElement>("input[type=hidden]")).toMatchObject({
      name: "status",
      value: "done",
    });
    expect(screen.getByRole<HTMLInputElement>("searchbox").required).toBe(false);
  });
});
