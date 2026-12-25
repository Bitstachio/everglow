import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { afterEach, beforeAll, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { changeComment, removeComment, sendComment } from "@/features/work/actions";
import { CommentForm } from "@/features/work/comment-form";
import { DoneCard } from "@/features/work/done-card";
import { OwnComment } from "@/features/work/own-comment";
import { describeRefusal } from "@/features/work/refusals";
import { stubDialog } from "@/testing/stub-dialog";

const push = vi.fn();
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ refresh, push }),
}));
vi.mock("@/features/work/actions", () => ({ sendComment: vi.fn(), changeComment: vi.fn(), removeComment: vi.fn() }));

let person = 0;
const show = ({ isFirstPage = true, memberId = `person-${++person}` } = {}) => {
  const card = (comment: { version: number; body: string } | null) => (
    <DoneCard id="comments" title="Comments">
      {comment && (
        <OwnComment
          comment={{ id: "c1", ...comment }}
          whose="Your comment"
          issueKey="EV-9"
          people={[]}
          memberId={memberId}
          header={<p>Dana</p>}
        >
          {comment.body}
        </OwnComment>
      )}
      <CommentForm issueKey="EV-9" people={[]} memberId={memberId} isFirstPage={isFirstPage} />
    </DoneCard>
  );
  const { rerender } = render(card({ version: 1, body: "Old words" }));
  return { memberId, update: (next: Parameters<typeof card>[0]) => rerender(card(next)) };
};

const press = (name: string) => act(async () => fireEvent.click(screen.getByRole("button", { name })));
const field = (name: string) => screen.getByLabelText<HTMLTextAreaElement>(name);
const fill = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });

/** Presses a button, types on while the answer is on its way, and lets it arrive. */
const typeWhile = async <T,>(
  action: Mock<(...args: never[]) => Promise<T>>,
  answer: T,
  button: string,
  name: string,
  value: string,
) => {
  let arrive = () => {};
  action.mockReturnValueOnce(new Promise((resolve) => (arrive = () => resolve(answer))));
  await press(button);
  field(name).focus();
  fill(name, value);
  await act(async () => arrive());
};

beforeAll(stubDialog);
beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  for (const action of [sendComment, removeComment]) vi.mocked(action).mockResolvedValue({ saved: null });
  vi.mocked(changeComment).mockResolvedValue({ saved: 2 });
});
afterEach(cleanup);

describe("CommentForm", () => {
  it("sends a comment, says so and empties itself", async () => {
    show();
    fill("New Comment", "Hello @lena");
    await press("Add Comment");
    expect(sendComment).toHaveBeenCalledExactlyOnceWith("EV-9", "Hello @lena", expect.any(String));
    expect(screen.getByText("Comment added")).toBeDefined();
    expect(field("New Comment").value).toBe("");
    expect(push).not.toHaveBeenCalled();
  });

  it("no longer says that the last comment was added when the next one isn't", async () => {
    show();
    fill("New Comment", "First");
    await press("Add Comment");
    vi.mocked(sendComment).mockRejectedValue(new Error("offline"));
    fill("New Comment", "Second");
    field("New Comment").focus();
    await press("Add Comment");
    expect(screen.getByRole("alert").textContent).toContain("Not Sure It Was Added");
    expect(screen.queryByText("Comment added")).toBeNull();
    expect(document.activeElement).toBe(field("New Comment"));
  });

  it("keeps what is typed while a comment is being sent, and the focus with it", async () => {
    show({ isFirstPage: false });
    fill("New Comment", "Hello");
    await typeWhile(vi.mocked(sendComment), { saved: null }, "Add Comment", "New Comment", "Hello and more");
    expect(field("New Comment").value).toBe("and more");
    expect(document.activeElement).toBe(field("New Comment"));
    expect(screen.getByText("Comment added, without what you typed since")).toBeDefined();
    expect(push).not.toHaveBeenCalled();
    await press("Add Comment");
    const [first, second] = vi.mocked(sendComment).mock.calls;
    expect([first?.[1], second?.[1]]).toEqual(["Hello", "and more"]);
    // Another comment, so another key.
    expect(first?.[2]).not.toBe(second?.[2]);
  });

  it("lets nobody change the words that are already on their way", async () => {
    show();
    fill("New Comment", "Hello");
    await typeWhile(vi.mocked(sendComment), { saved: null }, "Add Comment", "New Comment", "Hallo and more");
    expect(field("New Comment").value).toBe("");
    expect(screen.getByText("Comment added")).toBeDefined();
  });

  it("keeps all of it when the comment wasn't added", async () => {
    show();
    fill("New Comment", "Hello");
    const answer = { refusal: describeRefusal({ code: "UNAVAILABLE", fields: [] }) };
    await typeWhile(vi.mocked(sendComment), answer, "Add Comment", "New Comment", "Hello and more");
    expect(field("New Comment").value).toBe("Hello and more");
    fill("New Comment", "Hallo");
    expect(field("New Comment").value).toBe("Hallo");
  });

  it("goes to the first page, where the new comment is", async () => {
    show({ isFirstPage: false });
    fill("New Comment", "Hello");
    await press("Add Comment");
    expect(push).toHaveBeenCalledExactlyOnceWith("/issues/EV-9#comments");
  });

  it("sends nothing when there is nothing to send", async () => {
    show();
    fill("New Comment", "  \n ");
    await press("Add Comment");
    expect(sendComment).not.toHaveBeenCalled();
  });

  it("keeps the text when no answer came, and says that trying again is safe", async () => {
    vi.mocked(sendComment).mockRejectedValue(new Error("Failed to fetch"));
    show();
    fill("New Comment", "Hello");
    await press("Add Comment");
    expect(field("New Comment").value).toBe("Hello");
    expect(screen.getByRole("alert").textContent).toContain("may or may not have happened");
  });

  it("sends the same key until it is clear what became of the comment, also after a reload", async () => {
    vi.mocked(sendComment).mockRejectedValue(new Error("Failed to fetch"));
    const { memberId } = show();
    fill("New Comment", "Hello");
    await press("Add Comment");
    cleanup();
    show({ memberId });
    fill("New Comment", "Hello again");
    const made = { issueKey: "EV-9", commentId: "c1" };
    vi.mocked(sendComment).mockResolvedValue({ refusal: describeRefusal({ code: "SAVED_BEFORE", fields: [], made }) });
    await press("Add Comment");
    expect(screen.getByRole("alert").textContent).toContain("Your first try did add the comment");
    expect(field("New Comment").value).toBe("Hello again");
    vi.mocked(sendComment).mockResolvedValue({ saved: null });
    await press("Add Comment");
    const keys = vi.mocked(sendComment).mock.calls.map(([, , key]) => key);
    expect(keys[1]).toBe(keys[0]);
    // Now they know, and want another one.
    expect(keys[2]).not.toBe(keys[0]);
    expect(sessionStorage.length).toBe(0);
  });
});

describe("OwnComment", () => {
  it("saves a change of the version that was read", async () => {
    show();
    await press("Edit Comment");
    fill("Your Comment", "New words");
    await press("Save Changes");
    expect(changeComment).toHaveBeenCalledExactlyOnceWith({ id: "c1", version: 1 }, "New words");
    expect(screen.getByText("Comment changed")).toBeDefined();
  });

  it("keeps what is typed while a change is being saved, and saves it on top of that", async () => {
    const { update } = show();
    await press("Edit Comment");
    fill("Your Comment", "New words");
    await typeWhile(vi.mocked(changeComment), { saved: 2 }, "Save Changes", "Your Comment", "New words and more");
    update({ version: 2, body: "New words" });
    expect(field("Your Comment").value).toBe("New words and more");
    expect(document.activeElement).toBe(field("Your Comment"));
    expect(screen.queryByLabelText("Newer Comment")).toBeNull();
    await press("Save Changes");
    expect(changeComment).toHaveBeenLastCalledWith({ id: "c1", version: 2 }, "New words and more");
  });

  it.each([
    ["changed", "CHANGED_SINCE" as const, "Your Comment"],
    ["deleted", "NOT_FOUND" as const, "New Comment"],
  ])("keeps what is typed while the comment turns out to be %s", async (_, code, where) => {
    show();
    await press("Edit Comment");
    fill("Your Comment", "My words");
    const answer = { refusal: describeRefusal({ code, fields: [] }) };
    await typeWhile(vi.mocked(changeComment), answer, "Save Changes", "Your Comment", "My words and more");
    expect(field(where).value).toBe("My words and more");
  });

  it("shows a newer comment before it can be replaced", async () => {
    vi.mocked(changeComment).mockResolvedValueOnce({ refusal: describeRefusal({ code: "CHANGED_SINCE", fields: [] }) });
    const { update } = show();
    await press("Edit Comment");
    fill("Your Comment", "My words");
    await press("Save Changes");
    update({ version: 2, body: "Newer words" });
    expect(field("Your Comment").value).toBe("My words");
    expect(field("Newer Comment").value).toBe("Newer words");
    await press("Save Changes");
    expect(changeComment).toHaveBeenLastCalledWith({ id: "c1", version: 2 }, "My words");
  });

  it("leaves the words and the reason on a page that is older than the server", async () => {
    vi.mocked(changeComment).mockRejectedValue(new UnrecognizedActionError("not found"));
    show();
    await press("Edit Comment");
    fill("Your Comment", "My words");
    await press("Save Changes");
    expect(screen.getByRole("alert").textContent).toContain("Not Saved: The dashboard was updated");
    expect(field("Your Comment").value).toBe("My words");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("moves the text to the new comment when this one was deleted meanwhile", async () => {
    vi.mocked(changeComment).mockResolvedValue({ refusal: describeRefusal({ code: "NOT_FOUND", fields: [] }) });
    const { update } = show();
    fill("New Comment", "Already here");
    await press("Edit Comment");
    fill("Your Comment", "My words");
    await press("Save Changes");
    update(null);
    expect(field("New Comment").value).toBe("Already here\n\nMy words");
    expect(screen.getByText(/was deleted meanwhile/)).toBeDefined();
  });

  it("deletes only after it asked, and only the version that was read", async () => {
    show();
    await press("Delete Comment");
    expect(removeComment).not.toHaveBeenCalled();
    expect(screen.getByText("Your comment on EV-9: “Old words”")).toBeDefined();
    const buttons = screen.getAllByRole("button", { name: "Delete Comment" });
    await act(async () => fireEvent.click(buttons.at(-1)!));
    expect(removeComment).toHaveBeenCalledExactlyOnceWith({ id: "c1", version: 1 });
    expect(screen.getByText("Comment deleted")).toBeDefined();
  });

  it("says in the dialog why a comment was not deleted", async () => {
    vi.mocked(removeComment).mockResolvedValue({ refusal: describeRefusal({ code: "CHANGED_SINCE", fields: [] }) });
    show();
    await press("Delete Comment");
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Delete Comment" }).at(-1)!));
    expect(screen.getByRole("dialog").textContent).toContain("This was changed");
  });
});
