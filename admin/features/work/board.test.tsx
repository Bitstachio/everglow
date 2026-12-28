import { act, cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type Answer, saveIssue } from "@/features/work/actions";
import { Board } from "@/features/work/board";
import { BOARD_STATUSES } from "@/features/work/board-columns";
import { statusLabels } from "@/features/work/describe-issue";
import { type EditableIssue, toEditableRow } from "@/features/work/editable-issue";
import type { IssueStatus } from "@/features/work/generated/enums";
import { IssuesEditor } from "@/features/work/issue-editor";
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

const sam = { id: "sam", name: "Sam Reyes", handle: "sam", kind: "PERSON" as const };

const key = "EV-101";
const issueIn = (status: IssueStatus, changes: Partial<IssueSummary> = {}) => summaryOf(key, { status, ...changes });
const saved = (changes: Partial<IssueSummary>) => ({
  saved: toEditableRow(summaryOf(key, { version: 4, ...changes })),
});

const boardWith = (issue: IssueSummary, { more = 0, isAfterAction = false } = {}) => (
  <IssuesEditor choices={{ ...noChoices, members: [sam] }} memberId="sam" isAfterAction={isAfterAction}>
    <Board
      loadedAt={null}
      columns={BOARD_STATUSES.map((status) => {
        const issues = issue.status === status ? [issue] : [];
        return { status, issues, count: issues.length && issues.length + more, href: `/issues?status=${status}` };
      })}
    />
  </IssuesEditor>
);

const column = (status: IssueStatus) =>
  within(screen.getByRole("heading", { level: 2, name: new RegExp(statusLabels[status]) }).closest("section")!);
const choose = (to: string) =>
  act(async () => fireEvent.click(screen.getByRole("button", { name: `Move to ${to}`, hidden: true })));

const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
/** Drags the card over a column and lets it go there. Says whether the column would take it. */
const drag = async (to: IssueStatus) => {
  fireEvent.dragStart(screen.getByText("Save photos").closest("li")!, { dataTransfer });
  const target = screen.getByRole("heading", { level: 2, name: new RegExp(statusLabels[to]) }).closest("section")!;
  const over = createEvent.dragOver(target, { dataTransfer });
  fireEvent(target, over);
  if (over.defaultPrevented) await act(async () => fireEvent.drop(target, { dataTransfer }));
  return over.defaultPrevented;
};

beforeAll(() => {
  stubDialog();
  stubPopover();
});
beforeEach(() => {
  vi.resetAllMocks();
  let status: IssueStatus = "TODO";
  vi.mocked(saveIssue).mockImplementation(async (_, input) => {
    status = input.status ?? status;
    return saved({ status });
  });
});
afterEach(cleanup);

describe("Board", () => {
  it("moves a card by its menu at once, says so and takes the focus along", async () => {
    let answer = (_: Answer<EditableIssue>) => {};
    vi.mocked(saveIssue).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(boardWith(issueIn("TODO")));
    expect(screen.queryByRole("button", { name: "Move to Todo", hidden: true })).toBeNull();
    screen.getByRole("button", { name: `Move ${key}` }).focus();
    await choose("Done");
    expect(column("DONE").getByText("Save photos")).toBeDefined();
    expect([column("TODO").getByText("0"), column("DONE").getByText("1")]).toHaveLength(2);
    expect(document.activeElement).toBe(column("DONE").getByRole("button", { name: `Move ${key}` }));
    await act(async () => answer(saved({ status: "DONE" })));
    expect(saveIssue).toHaveBeenCalledExactlyOnceWith(key, { version: 3, status: "DONE" });
    expect(screen.getByText(`${key} moved to Done`)).toBeDefined();
  });

  it("moves a card by dragging it to another column", async () => {
    render(boardWith(issueIn("TODO")));
    expect(await drag("IN_PROGRESS")).toBe(true);
    expect(saveIssue).toHaveBeenCalledExactlyOnceWith(key, { version: 3, status: "IN_PROGRESS" });
    expect(column("IN_PROGRESS").getByText("Save photos")).toBeDefined();
  });

  it("doesn't take a card in its own column, or something else that is dragged over it", async () => {
    render(boardWith(issueIn("TODO")));
    expect(await drag("TODO")).toBe(false);
    fireEvent.dragEnd(screen.getByText("Save photos").closest("li")!);
    const target = screen.getByRole("heading", { level: 2, name: /Done/ }).closest("section")!;
    const over = createEvent.dragOver(target, { dataTransfer });
    fireEvent(target, over);
    expect(over.defaultPrevented).toBe(false);
  });

  it("changes the priority and who has it on the card, in one row with a move", async () => {
    render(boardWith(issueIn("TODO")));
    await openPopover(screen.getByRole("button", { name: `${key} Priority: High` }));
    await act(async () => fireEvent.click(screen.getByRole("option", { name: "Low" })));
    await choose("Done");
    await openPopover(screen.getByRole("button", { name: `${key} Assignee: Assign…` }));
    await act(async () => fireEvent.click(screen.getByRole("option", { name: "Sam Reyes (You)" })));
    expect(vi.mocked(saveIssue).mock.calls.map(([, input]) => input)).toMatchObject([
      { priority: "LOW" },
      { status: "DONE" },
      { assigneeId: "sam" },
    ]);
    expect(column("DONE").getByText("Save photos")).toBeDefined();
  });

  it("puts a card back that didn't move, and says why", async () => {
    vi.mocked(saveIssue).mockResolvedValue({
      refusal: describeRefusal({ code: "OPEN_SUB_ISSUES", fields: [] }),
    });
    render(boardWith(issueIn("TODO")));
    await choose("Done");
    expect(screen.getByRole("dialog").textContent).toContain("open sub-issues");
    expect(screen.getByText(`${key} Save photos`)).toBeDefined();
    expect(column("TODO").getByText("Save photos")).toBeDefined();
  });

  it("stays as it is after a change, and shows the new board once it is loaded again", async () => {
    const { rerender } = render(boardWith(issueIn("TODO")));
    await choose("Done");
    const newer = issueIn("IN_REVIEW", { version: 5 });
    rerender(boardWith(newer, { isAfterAction: true }));
    expect(column("DONE").getByText("Save photos")).toBeDefined();
    rerender(boardWith(newer));
    expect(column("IN_REVIEW").getByText("Save photos")).toBeDefined();
  });

  it("says how many more there are, and which columns are empty", () => {
    render(boardWith(issueIn("TODO"), { more: 7 }));
    expect(column("TODO").getByText("8")).toBeDefined();
    expect(column("TODO").getByRole("link", { name: "Show 7 More in Todo" }).getAttribute("href")).toBe(
      "/issues?status=TODO",
    );
    expect(column("DONE").getByText("No issues")).toBeDefined();
  });
});
