import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type Answer, saveIssue } from "@/features/work/actions";
import type { EditableIssue } from "@/features/work/editable-issue";
import { IssueEditor, IssuesEditor } from "@/features/work/issue-editor";
import { emptyForm } from "@/features/work/issue-form";
import { Markdown } from "@/features/work/markdown";
import { describeRefusal } from "@/features/work/refusals";
import { DrawnDescription } from "@/features/work/tick-box";
import { noChoices } from "@/features/work/testing/no-choices";
import { stubDialog } from "@/testing/stub-dialog";

vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/features/work/actions", () => ({ saveIssue: vi.fn() }));

const issueOf = (version: number, description: string): EditableIssue => ({
  key: "EV-9",
  version,
  form: { ...emptyForm, title: "Save photos", description },
  names: {
    type: { id: "t", name: "Bug" },
    area: { id: "a", name: "API" },
    project: null,
    assignee: null,
    labels: [],
    parent: null,
    blockedBy: [],
  },
});

/** The page as the server drew it, and the issue as this browser knows it. */
const page = (drawn: string, issue = issueOf(3, drawn)) => (
  <IssuesEditor choices={noChoices} memberId="dana">
    <IssueEditor issue={issue}>
      <DrawnDescription value={drawn}>
        <Markdown text={drawn} mentions={{ members: [], issues: [] }} canTick />
      </DrawnDescription>
    </IssueEditor>
  </IssuesEditor>
);
const box = (name: string) => screen.getByRole("checkbox", { name });
const isChecked = (name: string) => box(name).getAttribute("aria-checked") === "true";
const press = (name: string) => act(async () => fireEvent.click(box(name)));

const LIST = "Before [x] this\n\n- [x] same\n- [ ] same too\n  1. [ ] **inside** `it`\n\n> * [X] quoted\n";

beforeAll(stubDialog);
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(saveIssue).mockImplementation(async (_key, { version, description }) => ({
    saved: issueOf(version + 1, description!),
  }));
});
afterEach(cleanup);

describe("a box in the description", () => {
  it("is named by its line, and ticking it changes one letter", async () => {
    render(page(LIST));
    expect(screen.getAllByRole("checkbox").map((one) => one.getAttribute("aria-label"))).toEqual([
      "same",
      "same too",
      "inside it",
      "quoted",
    ]);
    await press("inside it");
    expect(saveIssue).toHaveBeenCalledExactlyOnceWith("EV-9", {
      version: 3,
      description: LIST.replace("1. [ ]", "1. [x]"),
    });
    await press("quoted");
    expect(saveIssue).toHaveBeenLastCalledWith("EV-9", {
      version: 4,
      description: LIST.replace("1. [ ]", "1. [x]").replace("[X]", "[ ]"),
    });
    expect(["same", "same too", "inside it", "quoted"].map(isChecked)).toEqual([true, false, true, false]);
  });

  it("shows the tick at once, and takes it back when it is refused", async () => {
    let answer = (_: Answer<EditableIssue>) => {};
    vi.mocked(saveIssue).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(page(LIST));
    await press("same too");
    expect(isChecked("same too")).toBe(true);
    await act(async () => answer({ refusal: describeRefusal({ code: "UNAVAILABLE", fields: [] }) }));
    expect(isChecked("same too")).toBe(false);
    expect(screen.getByRole("dialog").textContent).toContain("Description May Not Have Changed");
  });

  it("refuses when someone else changed the text, and never ticks another one", async () => {
    vi.mocked(saveIssue).mockResolvedValue({
      refusal: describeRefusal({ code: "CHANGED_SINCE", fields: [] }),
      newer: issueOf(7, `- [ ] new first line\n${LIST}`),
    });
    render(page(LIST));
    await press("same too");
    expect(screen.getByRole("dialog").textContent).toContain("The description was edited.");
    await press("same too");
    expect(saveIssue).toHaveBeenCalledOnce();
    expect(isChecked("same too")).toBe(false);
  });

  it("isn't tried when the page is older than what this browser knows", async () => {
    render(page(LIST, issueOf(7, `- [ ] new first line\n${LIST}`)));
    await press("same");
    expect(saveIssue).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog").textContent).toContain("The description was edited.");
  });
});

describe("finding the right box", () => {
  const parts = [
    "- [ ] a\n",
    "- [x] b\n",
    "* [X]\tc\n",
    "1. [ ] d\n",
    "  - [ ] e\n",
    "- [ ]\n",
    "- [ ] [x] f\n",
    "- [ ] **h**\n",
    "- [x] [i](https://example.com)\n",
    "-\t[ ]  g\n",
  ];
  const between = [
    "\n",
    "> ",
    "text [ ] here\n",
    "```\n- [ ] code\n```\n",
    "\uFEFF",
    "\r\n",
    "    ",
    "\0",
    "é😀 ",
    "- x\n\n  ",
  ];

  it("changes that one and nothing else, in any text", () => {
    let seed = 1;
    const pick = <T,>(from: T[]) => from[(seed = (seed * 48_271) % 2_147_483_647) % from.length]!;
    const states = (text: string) => {
      const { container, unmount } = render(page(text));
      const drawn = [...container.querySelectorAll("[role=checkbox]")].map((one) => one.getAttribute("aria-checked"));
      unmount();
      return drawn;
    };
    let ticked = 0;
    // One box of each text, and not all of them: each takes three drawings, and CI is slow at those.
    for (let round = 0; round < 60; round++) {
      const text = Array.from({ length: 6 }, () => pick(seed % 3 ? parts : between) + pick(["", "", "\n"])).join("");
      const { container, unmount } = render(page(text));
      const boxes = [...container.querySelectorAll("[role=checkbox]")];
      const before = boxes.map((one) => one.getAttribute("aria-checked"));
      const chosen = boxes.length ? pick(boxes) : undefined;
      if (chosen) fireEvent.click(chosen);
      unmount();
      if (!chosen) continue;
      const after = vi.mocked(saveIssue).mock.lastCall![1].description!;
      const wanted = before.map((state, at) => (boxes[at] === chosen ? String(state !== "true") : state));
      expect(states(after), JSON.stringify(text)).toEqual(wanted);
      expect(after).toHaveLength(text.length);
      ticked++;
    }
    expect(ticked).toBeGreaterThan(40);
  });
});

it("stays a picture in a comment", () => {
  render(<Markdown text={LIST} mentions={{ members: [], issues: [] }} />);
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.getAllByRole("img").map((one) => one.getAttribute("aria-label"))).toEqual([
    "Done:",
    "To do:",
    "To do:",
    "Done:",
  ]);
});
