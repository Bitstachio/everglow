import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type Answer, saveIssue, searchIssues } from "@/features/work/actions";
import { CloseButton } from "@/features/work/close-button";
import type { EditableIssue } from "@/features/work/editable-issue";
import { IssueDetailsCard } from "@/features/work/issue-details-card";
import { IssueEditor, IssuesEditor } from "@/features/work/issue-editor";
import { emptyForm, type FormChoices, type IssueForm } from "@/features/work/issue-form";
import { describeRefusal } from "@/features/work/refusals";
import { stubDialog } from "@/testing/stub-dialog";
import { openPopover, stubPopover } from "@/testing/stub-popover";

vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/features/work/actions", () => ({ saveIssue: vi.fn(), searchIssues: vi.fn() }));

const lena = { id: "lena", name: "Lena Berg", handle: "lena", kind: "PERSON" as const };
const sam = { id: "sam", name: "Sam Reyes", handle: "sam", kind: "PERSON" as const };
const bug = { id: "bug", name: "Bug" };
const [mobile, api] = [
  { id: "mobile", name: "Mobile" },
  { id: "api", name: "API" },
];
const labels = [
  { id: "risky", name: "Risky" },
  { id: "small", name: "Small" },
];
const choices: FormChoices = { types: [bug], areas: [mobile, api], labels, projects: [], members: [lena, sam] };
const blocker = { key: "EV-3", title: "Add a route", status: "TODO" as const };

const issueOf = (version: number, form: Partial<IssueForm> = {}): EditableIssue => {
  const full = { ...emptyForm, title: "Save photos", typeId: "bug", areaId: "api", ...form };
  return {
    key: "EV-9",
    version,
    form: full,
    names: {
      type: bug,
      area: api,
      project: null,
      assignee: choices.members.find(({ id }) => id === full.assigneeId) ?? null,
      labels: labels.filter(({ id }) => full.labelIds.includes(id)),
      parent: null,
      blockedBy: full.blockedBy === "EV-3" ? [blocker] : [],
    },
  };
};

const page = (issue: EditableIssue) => (
  <IssuesEditor choices={choices} memberId="sam">
    <IssueEditor issue={issue}>
      <CloseButton />
      <IssueDetailsCard createdBy="Dana" />
    </IssueEditor>
  </IssuesEditor>
);

const button = (label: string) => screen.getByRole("button", { name: new RegExp(`^${label}: `) });
const valueOf = (label: string) =>
  button(label)
    .getAttribute("aria-label")!
    .slice(label.length + 2);
const open = (label: string) => openPopover(button(label));
const pick = (option: string | RegExp) =>
  act(async () => fireEvent.click(screen.getByRole("option", { name: option })));
const choose = async (label: string, option: string) => {
  await open(label);
  await pick(option);
};
const dialog = () => screen.queryByRole("dialog")?.textContent;

/** Lets each answer wait until the test gives it. */
const holdAnswers = () => {
  const answers: ((answer: Answer<EditableIssue>) => void)[] = [];
  vi.mocked(saveIssue).mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
  return (at: number, answer: Answer<EditableIssue>) => act(async () => answers[at]!(answer));
};
const refusalOf = (code: Parameters<typeof describeRefusal>[0]["code"], fields: string[] = []) =>
  describeRefusal({ code, fields });

beforeAll(() => {
  stubDialog();
  stubPopover();
});
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(searchIssues).mockResolvedValue({ issues: [blocker], unfit: null });
});
afterEach(cleanup);

describe("a value in the details", () => {
  it("shows what was picked at once, and saves only that", async () => {
    const answer = holdAnswers();
    render(page(issueOf(4)));
    await choose("Priority", "High");
    expect(valueOf("Priority")).toBe("High");
    expect(saveIssue).toHaveBeenCalledExactlyOnceWith("EV-9", { version: 4, priority: "HIGH" });
    await answer(0, { saved: issueOf(5, { priority: "HIGH" }) });
    expect(valueOf("Priority")).toBe("High");
    expect(dialog()).toBeUndefined();
  });

  it("sends nothing for what is already chosen", async () => {
    render(page(issueOf(4)));
    await choose("Status", "Backlog");
    expect(saveIssue).not.toHaveBeenCalled();
  });

  it("says what to do where nothing is chosen, and puts yourself first", async () => {
    render(page(issueOf(4)));
    for (const words of ["Assign…", "Set Project", "Add Label", "Set Parent", "Add Blocker"]) {
      expect(screen.getByText(words)).toBeDefined();
    }
    await open("Assignee");
    expect(screen.getAllByRole("option").map((option) => option.getAttribute("aria-label"))).toEqual([
      "Unassigned",
      "Sam Reyes (You)",
      "Lena Berg",
    ]);
  });

  it("takes several labels while its menu stays open", async () => {
    vi.mocked(saveIssue)
      .mockResolvedValueOnce({ saved: issueOf(5, { labelIds: ["risky"] }) })
      .mockResolvedValueOnce({ saved: issueOf(6, { labelIds: ["risky", "small"] }) });
    render(page(issueOf(4)));
    await open("Labels");
    await pick("Risky");
    await pick("Small");
    expect(vi.mocked(saveIssue).mock.calls.map(([, input]) => input)).toEqual([
      { version: 4, labelIds: ["risky"] },
      { version: 5, labelIds: ["risky", "small"] },
    ]);
    expect(valueOf("Labels")).toBe("Risky, Small");
  });

  it("finds a blocker, and links to it at once", async () => {
    holdAnswers();
    render(page(issueOf(4)));
    await open("Blocked By");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    await pick(/Add a route/);
    expect(saveIssue).toHaveBeenCalledExactlyOnceWith("EV-9", { version: 4, blockedByKeys: ["EV-3"] });
    expect(screen.getByRole("link", { name: "EV-3 Add a route" }).getAttribute("href")).toBe("/issues/EV-3");
  });
});

describe("two quick changes", () => {
  it("go one after the other, the second with the version the first one made", async () => {
    const answer = holdAnswers();
    render(page(issueOf(4)));
    await choose("Priority", "High");
    await choose("Assignee", "Lena Berg");
    expect(saveIssue).toHaveBeenCalledOnce();
    expect([valueOf("Priority"), valueOf("Assignee")]).toEqual(["High", "Lena Berg"]);
    await answer(0, { saved: issueOf(5, { priority: "HIGH" }) });
    expect(vi.mocked(saveIssue).mock.calls[1]).toEqual(["EV-9", { version: 5, assigneeId: "lena" }]);
    expect(valueOf("Assignee")).toBe("Lena Berg");
    await answer(1, { saved: issueOf(6, { priority: "HIGH", assigneeId: "lena" }) });
    expect([valueOf("Priority"), valueOf("Assignee")]).toEqual(["High", "Lena Berg"]);
  });

  it("include Mark Done, which doesn't refuse itself", async () => {
    const answer = holdAnswers();
    render(page(issueOf(4)));
    await choose("Priority", "High");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Mark Done" })));
    expect(valueOf("Status")).toBe("Done");
    await answer(0, { saved: issueOf(5, { priority: "HIGH" }) });
    await answer(1, { saved: issueOf(6, { priority: "HIGH", status: "DONE" }) });
    expect(vi.mocked(saveIssue).mock.calls[1]).toEqual(["EV-9", { version: 5, status: "DONE" }]);
    expect(screen.getByText("Marked done")).toBeDefined();
    expect(screen.getByRole("button", { name: "Reopen Issue" })).toBeDefined();
    await choose("Status", "Todo");
    expect(screen.queryByText("Marked done")).toBeNull();
  });

  it("don't fall together: a refusal of one leaves the other", async () => {
    const answer = holdAnswers();
    render(page(issueOf(4)));
    await choose("Status", "Done");
    await choose("Priority", "High");
    await choose("Status", "Canceled");
    await answer(0, { refusal: refusalOf("OPEN_SUB_ISSUES") });
    expect(valueOf("Status")).toBe("Backlog");
    expect(dialog()).toContain("Status Not Changed");
    expect(dialog()).toContain("EV-9 Save photos");
    await answer(1, { saved: issueOf(5, { priority: "HIGH" }) });
    // The second status was chosen on top of the refused one, so it went with it.
    expect(vi.mocked(saveIssue).mock.calls.map(([, input]) => input)).toEqual([
      { version: 4, status: "DONE" },
      { version: 4, priority: "HIGH" },
    ]);
    expect(valueOf("Priority")).toBe("High");
  });

  it("both go back when the answer is lost, and one dialog names both", async () => {
    let lose = () => {};
    vi.mocked(saveIssue).mockReturnValue(new Promise((_, reject) => (lose = () => reject(new Error("offline")))));
    render(page(issueOf(4)));
    await choose("Priority", "High");
    await choose("Assignee", "Lena Berg");
    await act(async () => lose());
    expect(saveIssue).toHaveBeenCalledOnce();
    expect(dialog()).toContain("Priority and Assignee May Not Have Changed");
    expect(dialog()).toContain("may or may not have happened");
    expect([valueOf("Priority"), valueOf("Assignee")]).toEqual(["No Priority", "Assign…"]);
  });

  it("both go back when the page is too old, and one dialog says that nothing was saved", async () => {
    let refuse = () => {};
    const answer = new Promise<never>((_, reject) => (refuse = () => reject(new UnrecognizedActionError("not found"))));
    vi.mocked(saveIssue).mockReturnValue(answer);
    render(page(issueOf(4)));
    await choose("Priority", "High");
    await choose("Assignee", "Lena Berg");
    await act(async () => refuse());
    expect(saveIssue).toHaveBeenCalledOnce();
    expect(dialog()).toContain("Priority and Assignee Not Changed");
    expect(dialog()).toContain("The dashboard was updated");
    expect([valueOf("Priority"), valueOf("Assignee")]).toEqual(["No Priority", "Assign…"]);
  });
});

describe("when someone else saved first", () => {
  const changedSince = (newer: EditableIssue) => ({ refusal: refusalOf("CHANGED_SINCE"), newer });

  it("keeps both changes when they are about different values", async () => {
    vi.mocked(saveIssue)
      .mockResolvedValueOnce(changedSince(issueOf(7, { status: "TODO" })))
      .mockResolvedValueOnce({ saved: issueOf(8, { status: "TODO", priority: "HIGH" }) });
    render(page(issueOf(4)));
    await choose("Priority", "High");
    expect(vi.mocked(saveIssue).mock.calls[1]).toEqual(["EV-9", { version: 7, priority: "HIGH" }]);
    expect([valueOf("Status"), valueOf("Priority")]).toEqual(["Todo", "High"]);
    expect(dialog()).toBeUndefined();
  });

  it("never replaces what they chose for the same value, and shows it", async () => {
    vi.mocked(saveIssue).mockResolvedValue(changedSince(issueOf(7, { priority: "LOW" })));
    render(page(issueOf(4)));
    await choose("Priority", "High");
    expect(saveIssue).toHaveBeenCalledOnce();
    expect(valueOf("Priority")).toBe("Low");
    expect(dialog()).toContain("Priority is now Low.");
  });

  it.each([
    ["Priority", { priority: "LOW" }, "High", "Priority is now Low."],
    ["Labels", { labelIds: ["small"] }, "Risky", "Labels are now Small."],
    ["Part Of", { parent: "EV-7" }, /^EV-3/, "Parent issue is now EV-7."],
    ["Blocked By", { blockedBy: "EV-7" }, /^EV-3/, "Blocked by EV-7 now."],
  ] as const)("never replaces what came to the page while the menu was open: %s", async (label, theirs, mine, now) => {
    const { rerender } = render(page(issueOf(4)));
    await open(label);
    await screen.findByRole("option", { name: mine });
    rerender(page(issueOf(5, theirs as Partial<IssueForm>)));
    await pick(mine);
    expect(saveIssue).not.toHaveBeenCalled();
    expect(dialog()).toContain(now);
  });

  it("is replaced by the next choice, which was made knowing it", async () => {
    vi.mocked(saveIssue).mockResolvedValue({ saved: issueOf(6, { priority: "HIGH" }) });
    const { rerender } = render(page(issueOf(4)));
    await open("Priority");
    rerender(page(issueOf(5, { priority: "LOW" })));
    await pick("High");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Close" })));
    await choose("Priority", "High");
    expect(saveIssue).toHaveBeenCalledExactlyOnceWith("EV-9", { version: 5, priority: "HIGH" });
  });

  it("gives up after three tries", async () => {
    let version = 4;
    vi.mocked(saveIssue).mockImplementation(async () => changedSince(issueOf(++version)));
    render(page(issueOf(4)));
    await choose("Priority", "High");
    expect(saveIssue).toHaveBeenCalledTimes(3);
    expect(valueOf("Priority")).toBe("No Priority");
    expect(dialog()).toContain("Priority Not Changed");
  });

  it("shows a newer page, and not an older one", async () => {
    vi.mocked(saveIssue).mockResolvedValue({ saved: issueOf(5, { priority: "HIGH" }) });
    const { rerender } = render(page(issueOf(4)));
    await choose("Priority", "High");
    rerender(page(issueOf(4)));
    expect(valueOf("Priority")).toBe("High");
    rerender(page(issueOf(6, { priority: "LOW" })));
    expect(valueOf("Priority")).toBe("Low");
  });
});

it("says in fitting words that a choice is gone", async () => {
  vi.mocked(saveIssue).mockResolvedValue({ refusal: refusalOf("INVALID_INPUT", ["assigneeId"]) });
  render(page(issueOf(4)));
  await choose("Assignee", "Lena Berg");
  expect(dialog()).toContain("This person can’t be given issues any more");
  expect(dialog()).not.toContain("under a field");
});
