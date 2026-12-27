import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addIssue } from "@/features/work/actions";
import { NewIssueForm } from "@/features/work/new-issue-form";
import { describeRefusal } from "@/features/work/refusals";
import { stubDialog } from "@/testing/stub-dialog";
import { SESSION_OVER } from "@/lib/auth/session-over";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ push, refresh: vi.fn() }),
}));
vi.mock("@/features/work/actions", () => ({ addIssue: vi.fn() }));

const named = (...names: string[]) => names.map((name) => ({ id: `id-${name}`, name }));
const choices = {
  types: named("Feature", "Bug"),
  areas: named("API", "Mobile"),
  labels: named("Contract change"),
  projects: [],
  members: [{ id: "id-sam", name: "Sam Reyes", handle: "sam.r", kind: "PERSON" as const }],
};

let person = 0;
const show = (parent: string | null = null, memberId = `person-${++person}`) => {
  render(<NewIssueForm choices={choices} parent={parent} memberId={memberId} />);
  return memberId;
};
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const fill = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const create = () => act(async () => fireEvent.click(screen.getByRole("button", { name: "Create Issue" })));

beforeAll(stubDialog);
beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  vi.mocked(addIssue).mockResolvedValue({ saved: "EV-9" });
});
afterEach(cleanup);

describe("NewIssueForm", () => {
  it("creates what was filled in and opens it", async () => {
    show("EV-4");
    fill("Title", "Pick several photos");
    fill("Area", "id-Mobile");
    fireEvent.click(field("Contract change"));
    await create();
    expect(addIssue).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: "Pick several photos",
        typeId: "id-Feature",
        areaId: "id-Mobile",
        labelIds: ["id-Contract change"],
        parentKey: "EV-4",
      }),
      expect.any(String),
    );
    expect(push).toHaveBeenCalledExactlyOnceWith("/issues/EV-9");
    expect(sessionStorage.length).toBe(0);
  });

  it("creates one issue, however often it is sent while the new page is on its way", async () => {
    show();
    fill("Title", "A title");
    fill("Area", "id-API");
    // What Cmd+Enter does, which no switched off button stops.
    const send = () => act(async () => fireEvent.submit(field("Title").form!));
    await send();
    await send();
    expect(addIssue).toHaveBeenCalledOnce();
    expect(push).toHaveBeenCalledOnce();
  });

  it("takes no more changes once it is sent, because they would be in no issue", async () => {
    let answer: (saved: { saved: string }) => void = () => {};
    vi.mocked(addIssue).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    show();
    fill("Title", "A title");
    fill("Area", "id-API");
    await create();
    fill("Title", "A title and more");
    expect(field("Title").value).toBe("A title");
    await act(async () => answer({ saved: "EV-9" }));
    fill("Title", "A title and more");
    expect(field("Title").value).toBe("A title");
    expect(sessionStorage.length).toBe(0);
  });

  it("changes the template with the type until someone writes", () => {
    show();
    expect(field("Description").value).toContain("## Problem");
    fireEvent.click(field("Bug"));
    expect(field("Description").value).toContain("## What happens");
    fill("Description", "My own words");
    fireEvent.click(field("Feature"));
    expect(field("Description").value).toBe("My own words");
  });

  it("keeps everything on a refusal, and shows which field to change", async () => {
    vi.mocked(addIssue).mockResolvedValue({
      refusal: describeRefusal({ code: "INVALID_INPUT", fields: ["parentKey"] }),
    });
    show();
    fill("Title", "A title");
    fill("Area", "id-API");
    fill("Parent Issue", "EV-99999");
    await create();
    expect(screen.getByRole("alert").textContent).toContain("Look for the note under a field");
    expect(document.activeElement).toBe(field("Parent Issue"));
    expect(field("Title").value).toBe("A title");
    expect(push).not.toHaveBeenCalled();
  });

  it("keeps everything when the answer is lost, also after a reload", async () => {
    vi.mocked(addIssue).mockRejectedValue(new Error("Failed to fetch"));
    const memberId = show();
    fill("Title", "A title");
    fill("Area", "id-API");
    await create();
    expect(screen.getByRole("alert").textContent).toContain("Not Sure It Was Created: There was no clear answer");
    cleanup();
    show(null, memberId);
    expect(field("Title").value).toBe("A title");
    cleanup();
    show(null, "somebody else");
    expect(field("Title").value).toBe("");
  });

  it.each([
    ["the sign-in ended", new Error(SESSION_OVER), "Your sign-in ended"],
    ["the dashboard was updated", new UnrecognizedActionError("not found"), "The dashboard was updated"],
  ])("says that nothing was saved when %s, and keeps everything", async (_, error, why) => {
    vi.mocked(addIssue).mockRejectedValue(error);
    show();
    fill("Title", "A title");
    fill("Area", "id-API");
    await create();
    expect(screen.getByRole("alert").textContent).toContain(`Not Created: ${why}`);
    expect(screen.getByRole("alert").textContent).toContain("nothing was saved");
    expect(field("Title").value).toBe("A title");
  });

  it("links the issue that the first try made, and makes another one only when asked again", async () => {
    vi.mocked(addIssue).mockRejectedValueOnce(new Error("Failed to fetch"));
    show();
    fill("Title", "A title");
    fill("Area", "id-API");
    await create();
    fill("Title", "A better title");
    const made = { issueKey: "EV-8", commentId: null };
    vi.mocked(addIssue).mockResolvedValueOnce({
      refusal: describeRefusal({ code: "SAVED_BEFORE", fields: [], made }),
    });
    await create();
    expect(screen.getByRole("link", { name: "Open EV-8" }).getAttribute("href")).toBe("/issues/EV-8");
    expect(field("Title").value).toBe("A better title");
    await create();
    const keys = vi.mocked(addIssue).mock.calls.map(([, key]) => key);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("starts anew with a new key after the form was thrown away", async () => {
    vi.mocked(addIssue).mockRejectedValueOnce(new Error("Failed to fetch"));
    show();
    fill("Title", "A title");
    fill("Area", "id-API");
    await create();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 1_000 });
    const discard = within(screen.getByRole("dialog")).getByRole("button", { name: "Discard Issue" });
    await act(async () => fireEvent.click(discard));
    vi.useRealTimers();
    expect(sessionStorage.length).toBe(0);
  });

  it("asks before it throws away what was written", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(push).toHaveBeenCalledExactlyOnceWith("/issues");
    fill("Title", "A title");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(push).toHaveBeenCalledOnce();
    expect(screen.getByRole("dialog").textContent).toContain("Discard IssueA title");
    expect(screen.getByText("What you wrote here is deleted. This can’t be undone.")).toBeDefined();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Discard Issue" })));
    expect(push).toHaveBeenCalledTimes(2);
    expect(field("Title").value).toBe("");
  });
});
