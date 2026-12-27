import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { saveIssue } from "@/features/work/actions";
import { toEditableRow } from "@/features/work/editable-issue";
import { IssuesEditor } from "@/features/work/issue-editor";
import { IssueTable } from "@/features/work/issue-table";
import type { IssueSummary } from "@/features/work/list-issues";
import { describeRefusal } from "@/features/work/refusals";
import { noChoices } from "@/features/work/testing/no-choices";
import { summaryOf } from "@/features/work/testing/sample-summary";
import { stubDialog } from "@/testing/stub-dialog";
import { openPopover, stubPopover } from "@/testing/stub-popover";

vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/features/work/actions", () => ({ saveIssue: vi.fn() }));

const risky = { id: "risky", name: "Risky" };
const now = Date.parse("2026-12-20T15:00:00Z");

const keys = ["EV-101", "EV-102"];
const issues = keys.map((key) => summaryOf(key));

const table = (rows: IssueSummary[], isAfterAction = false) => (
  <IssuesEditor choices={{ ...noChoices, labels: [risky] }} memberId="sam" isAfterAction={isAfterAction}>
    <IssueTable label="Todo" issues={rows} now={now} />
  </IssuesEditor>
);
const rows = () => screen.getAllByRole("row").slice(1);
const pick = async (name: string, option: string) => {
  await openPopover(screen.getByRole("button", { name }));
  await act(async () => fireEvent.click(screen.getByRole("option", { name: option })));
};

beforeAll(() => {
  stubDialog();
  stubPopover();
});
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(saveIssue).mockImplementation(async (key, { version, status = "TODO" }) => ({
    saved: toEditableRow(summaryOf(key, { version: version + 1, status })),
  }));
});
afterEach(cleanup);

describe("a row of the list", () => {
  it("changes its status right there, and stays where it is until the list is loaded again", async () => {
    const { rerender } = render(table(issues));
    await pick(`${keys[1]} Status: Todo`, "Done");
    expect(saveIssue).toHaveBeenCalledExactlyOnceWith(keys[1], { version: 3, status: "DONE" });
    // The page that comes with the answer has it in another group, and an older one in its place.
    const without = [issues[0]!, summaryOf("EV-55")];
    rerender(table(without, true));
    const row = within(rows()[1]!);
    expect(row.getByRole("button", { name: `${keys[1]} Status: Done` })).toBeDefined();
    expect(row.getByText("Just now")).toBeDefined();
    expect(within(rows()[0]!).getByText("3h ago")).toBeDefined();
    rerender(table(without));
    expect(within(rows()[1]!).getByText("EV-55")).toBeDefined();
  });

  it("takes labels, and a menu for everything else it shows", async () => {
    render(table(issues));
    await pick(`${keys[0]} Labels: Add Label`, "Risky");
    expect(saveIssue).toHaveBeenCalledExactlyOnceWith(keys[0], { version: 3, labelIds: ["risky"] });
    for (const value of ["Priority: High", "Type: Bug", "Area: API", "Assignee: Assign…"]) {
      expect(screen.getByRole("button", { name: `${keys[0]} ${value}` })).toBeDefined();
    }
  });

  it("names every issue in one dialog when the connection is gone", async () => {
    let disconnect = () => {};
    vi.mocked(saveIssue).mockImplementation(
      () =>
        new Promise((_, reject) => {
          disconnect = () => reject(new Error("offline"));
        }),
    );
    render(table(issues));
    await pick(`${keys[0]} Status: Todo`, "Done");
    await pick(`${keys[1]} Status: Todo`, "Done");
    await act(async () => disconnect());
    expect(saveIssue).toHaveBeenCalledOnce();
    expect(screen.getByRole("dialog").textContent).toContain(`${keys[0]} Save photos, ${keys[1]} Save photos`);
    expect(screen.getAllByRole("button", { name: /Status: Todo/ })).toHaveLength(2);
  });

  it("goes back alone when one is refused", async () => {
    vi.mocked(saveIssue).mockResolvedValueOnce({
      refusal: describeRefusal({ code: "OPEN_SUB_ISSUES", fields: [] }),
    });
    render(table(issues));
    await pick(`${keys[0]} Status: Todo`, "Done");
    await pick(`${keys[1]} Status: Todo`, "Done");
    expect(screen.getByRole("button", { name: `${keys[0]} Status: Todo` })).toBeDefined();
    expect(screen.getByRole("button", { name: `${keys[1]} Status: Done` })).toBeDefined();
  });
});

describe("a press on a row", () => {
  const opened = vi.fn();
  const press = (target: Element) => {
    const link = screen.getAllByRole("link")[0]!;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      opened(event.metaKey);
    });
    fireEvent.click(target, { metaKey: true });
  };

  it("opens the issue, in a new tab with the usual key", () => {
    render(table(issues));
    press(within(rows()[0]!).getByText("3h ago"));
    expect(opened).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("doesn't on a value, in its menu, or while text is selected", async () => {
    render(table(issues));
    press(screen.getByRole("button", { name: `${keys[0]} Priority: High` }));
    await openPopover(screen.getByRole("button", { name: `${keys[0]} Status: Todo` }));
    press(screen.getByRole("listbox"));
    getSelection()!.selectAllChildren(screen.getByText(keys[0]!));
    press(within(rows()[0]!).getByText("3h ago"));
    getSelection()!.removeAllRanges();
    expect(opened).not.toHaveBeenCalled();
  });
});
