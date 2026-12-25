import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { saveIssue } from "@/features/work/actions";
import type { EditableIssue } from "@/features/work/editable-issue";
import { IssueEditor, IssuesEditor } from "@/features/work/issue-editor";
import { emptyForm } from "@/features/work/issue-form";
import { IssueTitle } from "@/features/work/issue-title";
import { describeRefusal } from "@/features/work/refusals";
import { noChoices } from "@/features/work/testing/no-choices";
import { stubDialog } from "@/testing/stub-dialog";

vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/features/work/actions", () => ({ saveIssue: vi.fn() }));

const issueOf = (version: number, title: string): EditableIssue => ({
  key: "EV-9",
  version,
  form: { ...emptyForm, title },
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

let person = 0;
const show = (memberId = `person-${++person}`, issue = issueOf(3, "Old title")) => {
  render(
    <IssuesEditor choices={noChoices} memberId="dana">
      <IssueEditor issue={issue}>
        <IssueTitle memberId={memberId} />
      </IssueEditor>
    </IssuesEditor>,
  );
  return memberId;
};
const title = () => screen.getByRole("button", { description: "Edit Title" });
const field = () => screen.getByLabelText<HTMLTextAreaElement>("Title");
const open = () => act(async () => fireEvent.click(title()));
const fill = (value: string) => fireEvent.change(field(), { target: { value } });
const press = (key: string) => act(async () => fireEvent.keyDown(field(), { key }));
const wording = () => title().firstChild!.textContent;

beforeAll(stubDialog);
beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  vi.mocked(saveIssue).mockImplementation(async (_key, { title: next }) => ({ saved: issueOf(4, next!) }));
});
afterEach(cleanup);

describe("IssueTitle", () => {
  it("is edited where it stands, and saved with Enter", async () => {
    show();
    await open();
    expect(document.activeElement).toBe(field());
    fill("  New \n title ");
    await press("Enter");
    expect(saveIssue).toHaveBeenCalledExactlyOnceWith("EV-9", { version: 3, title: "New title" });
    expect(wording()).toBe("New title");
    expect(document.activeElement).toBe(title());
    expect(sessionStorage.length).toBe(0);
  });

  it("opens at the letter that was pressed, with nothing selected", async () => {
    show();
    const words = title().firstChild!;
    document.caretPositionFromPoint = () => ({ offsetNode: words, offset: 4 }) as unknown as CaretPosition;
    await act(async () => fireEvent.click(title(), { detail: 1 }));
    expect([field().selectionStart, field().selectionEnd]).toEqual([4, 4]);
    await press("Escape");
    // With Enter or Space, where the browser has no place to give.
    await act(async () => fireEvent.click(title(), { detail: 0 }));
    expect([field().selectionStart, field().selectionEnd]).toEqual([9, 9]);
  });

  it.each(["blur", "Enter"])("is never saved when nobody changed it, also with spare spaces in it: %s", async (how) => {
    show(undefined, issueOf(3, "Two  spaces"));
    await open();
    fill("Two spaces ");
    await (how === "blur" ? act(async () => fireEvent.blur(field())) : press(how));
    expect(saveIssue).not.toHaveBeenCalled();
    expect(wording()).toBe("Two  spaces");
    expect(sessionStorage.length).toBe(0);
  });

  it("stays as it was with Escape", async () => {
    show();
    await open();
    fill("New title");
    await press("Escape");
    expect(saveIssue).not.toHaveBeenCalled();
    expect(wording()).toBe("Old title");
    expect(document.activeElement).toBe(title());
  });

  it("is saved with a press elsewhere, and only once", async () => {
    show();
    await open();
    fill("New title");
    await act(async () => fireEvent.blur(field()));
    expect(saveIssue).toHaveBeenCalledOnce();
    expect(wording()).toBe("New title");
  });

  it("can't be empty: Enter says so, and leaving takes the old one back", async () => {
    show();
    await open();
    fill(" \u200B ");
    await press("Enter");
    expect(screen.getByRole("alert").textContent).toContain("Write a title");
    expect(field().getAttribute("aria-invalid")).toBe("true");
    await act(async () => fireEvent.blur(field()));
    expect(wording()).toBe("Old title");
    expect(saveIssue).not.toHaveBeenCalled();
  });

  it("comes back with what was typed when it is refused, and is saved on top of theirs next", async () => {
    vi.mocked(saveIssue).mockResolvedValueOnce({
      refusal: describeRefusal({ code: "CHANGED_SINCE", fields: [] }),
      newer: issueOf(5, "Their title"),
    });
    show();
    await open();
    fill("My title");
    await press("Enter");
    expect(screen.getByRole("dialog").textContent).toContain("The title is now “Their title”.");
    expect(field().value).toBe("My title");
    await press("Enter");
    expect(saveIssue).toHaveBeenLastCalledWith("EV-9", { version: 5, title: "My title" });
  });

  it("keeps what was typed through a lost answer and a reload", async () => {
    vi.mocked(saveIssue).mockRejectedValue(new Error("offline"));
    const memberId = show();
    await open();
    fill("My title");
    await press("Enter");
    cleanup();
    show(memberId);
    expect(field().value).toBe("My title");
  });

  it("asks before what was typed earlier replaces a title that someone gave it since", async () => {
    vi.mocked(saveIssue).mockRejectedValueOnce(new Error("offline"));
    const memberId = show();
    await open();
    fill("My title");
    await press("Enter");
    cleanup();
    show(memberId, issueOf(4, "Their title"));
    expect(field().value).toBe("My title");
    await press("Enter");
    expect(saveIssue).toHaveBeenCalledOnce();
    expect(screen.getByRole("dialog").textContent).toContain("The title is now “Their title”.");
    expect(field().value).toBe("My title");
    await press("Enter");
    expect(saveIssue).toHaveBeenLastCalledWith("EV-9", { version: 4, title: "My title" });
  });
});
