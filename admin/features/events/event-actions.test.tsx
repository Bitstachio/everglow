import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { editTitle, endReview, removeCover, restoreEvent, suspendEvent } from "@/features/events/actions";
import { EventActions } from "@/features/events/event-actions";
import { EventContent } from "@/features/events/event-content";
import { stubDialog, typeWord } from "@/testing/stub-dialog";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/toast", () => ({ useToast: () => toast }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/features/events/actions", () => ({
  editTitle: vi.fn(),
  endReview: vi.fn(),
  removeCover: vi.fn(),
  restoreEvent: vi.fn(),
  suspendEvent: vi.fn(),
}));

const change = (text: string, finalWord: string | null = null) => ({ consequences: [text], finalWord });
const at = "2026-12-20T15:00:00.123Z";
const lossIfRestored = { photos: 12, event: false };
const lossIfSuspended = { photos: 7, event: true };
const lossIfReviewEnds = { photos: 3, event: false };
const actions = (state: { suspendedAt?: string; underReviewAt?: string } = {}, finalWord: string | null = null) => (
  <EventActions
    eventId="e1"
    title="Lake weekend"
    shown={{
      suspendedAt: null,
      underReviewAt: null,
      newestEventReportAt: "2026-12-20T16:00:00.456Z",
      lossIfRestored,
      lossIfReviewEnds,
      lossIfSuspended,
      ...state,
    }}
    suspension={change("It is hidden.")}
    restoration={change("It is back.", finalWord)}
    reviewEnd={change("People can join.", finalWord)}
  />
);
const content = (title = "Lake weekend", coverVersion: string | null = "v1") => (
  <EventContent
    eventId="e1"
    title={title}
    coverVersion={coverVersion}
    titleEdit={change("The new title shows.")}
    coverRemoval={change("It is deleted.", "Lake weekend")}
  />
);
const buttons = () => screen.getAllByRole("button").map(({ textContent }) => textContent);
const open = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const confirm = (name: string) =>
  act(async () => void fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name })));

beforeAll(stubDialog);
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("EventActions", () => {
  it.each([
    [{}, ["Suspend Event"]],
    [{ underReviewAt: at }, ["End Review", "Suspend Event"]],
    [{ suspendedAt: at }, ["Restore Event"]],
    [{ suspendedAt: at, underReviewAt: at }, ["Restore Event"]],
  ])("offers what makes sense now: %j", (state, expected) => {
    render(actions(state));
    expect(buttons()).toEqual(expected);
  });

  it.each([
    [
      {},
      "Suspend Event",
      suspendEvent,
      "It is hidden.",
      "“Lake weekend” is suspended.",
      { shown: { loss: lossIfSuspended } },
    ],
    [
      { suspendedAt: at },
      "Restore Event",
      restoreEvent,
      "It is back.",
      "“Lake weekend” is restored.",
      {
        shown: {
          suspendedAt: at,
          underReviewAt: null,
          newestEventReportAt: "2026-12-20T16:00:00.456Z",
          loss: lossIfRestored,
        },
      },
    ],
    [
      { suspendedAt: at, underReviewAt: at },
      "Restore Event",
      restoreEvent,
      "It is back.",
      "“Lake weekend” is restored. If a report about it is still open, it stays under review: decide that report next.",
      {
        shown: {
          suspendedAt: at,
          underReviewAt: at,
          newestEventReportAt: "2026-12-20T16:00:00.456Z",
          loss: lossIfRestored,
        },
      },
    ],
    [
      { underReviewAt: at },
      "End Review",
      endReview,
      "People can join.",
      "The review of “Lake weekend” is over.",
      { shown: { underReviewAt: at, loss: lossIfReviewEnds } },
    ],
  ])("asks, does it, and says so (%j)", async (state, label, action, text, done, sent) => {
    vi.mocked(action).mockResolvedValue(null);
    render(actions(state));
    open(label);
    expect(within(screen.getByRole("dialog", { name: label })).getByText("“Lake weekend”")).toBeDefined();
    expect(screen.getByText(text)).toBeDefined();
    expect(action).not.toHaveBeenCalled();
    await confirm(label);
    expect(action).toHaveBeenCalledWith({ eventId: "e1", ...sent });
    expect(toast).toHaveBeenCalledExactlyOnceWith({ message: done });
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Event Status" }));
  });

  it("sends what the page showed when it was asked, not what it shows by now", async () => {
    vi.mocked(endReview).mockResolvedValue({ message: "This has changed.", next: "reload" });
    const { rerender } = render(actions({ underReviewAt: at }));
    open("End Review");
    rerender(actions({ underReviewAt: "2026-12-21T09:00:00.000Z" }));
    await confirm("End Review");
    expect(vi.mocked(endReview).mock.lastCall![0].shown.underReviewAt).toBe(at);
  });

  it.each([
    [{ suspendedAt: at }, "Restore Event", "The deletion can’t be undone."],
    [{ underReviewAt: at }, "End Review", "This can’t be undone."],
  ])("says what is final: %j", (state, label, final) => {
    render(actions(state, "Lake weekend"));
    open(label);
    expect(screen.getByText(/can’t be undone/).textContent).toBe(final);
  });

  it("asks for the title when photos are lost with it", async () => {
    vi.mocked(endReview).mockResolvedValue(null);
    render(actions({ underReviewAt: at }, "Lake weekend"));
    open("End Review");
    await confirm("End Review");
    expect(endReview).not.toHaveBeenCalled();
    typeWord("lake weekend");
    await confirm("End Review");
    expect(endReview).toHaveBeenCalledTimes(1);
  });
});

describe("EventContent", () => {
  it("shows the old title next to the new one, and sends only a title that can be one", async () => {
    vi.mocked(editTitle).mockImplementation(async () => {
      rerender(content("Weekend"));
      return null;
    });
    const { rerender } = render(content());
    open("Edit Title");
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("Old Title").nextElementSibling!.textContent).toBe("Lake weekend");
    await confirm("Edit Title");
    expect(screen.getByRole("alert").textContent).toContain("has now");
    fireEvent.change(dialog.getByRole("textbox", { name: "New Title" }), { target: { value: " Weekend " } });
    expect(editTitle).not.toHaveBeenCalled();
    await confirm("Edit Title");
    expect(editTitle).toHaveBeenCalledWith({ eventId: "e1", title: "Weekend", shown: "Lake weekend" });
    expect(toast).toHaveBeenCalledExactlyOnceWith({ message: "The title is now “Weekend”." });
  });

  it("keeps a title that was refused, beside the one the event has by now", async () => {
    vi.mocked(editTitle).mockResolvedValue({ message: "This has changed.", next: "reload" });
    const { rerender } = render(content());
    open("Edit Title");
    fireEvent.change(screen.getByRole("textbox", { name: "New Title" }), { target: { value: "Weekend" } });
    await confirm("Edit Title");
    fireEvent.click(screen.getByRole("button", { name: "Reload Page" }));
    rerender(content("Lake house weekend"));
    open("Edit Title");
    expect(screen.getByText("Old Title").nextElementSibling!.textContent).toBe("Lake house weekend");
    expect((screen.getByRole("textbox", { name: "New Title" }) as HTMLInputElement).value).toBe("Weekend");
    vi.mocked(editTitle).mockResolvedValue(null);
    await confirm("Edit Title");
    expect(editTitle).toHaveBeenLastCalledWith({ eventId: "e1", title: "Weekend", shown: "Lake house weekend" });
  });

  it("removes a cover only once the title is typed, and only the one the page knew of", async () => {
    vi.mocked(removeCover).mockResolvedValue(null);
    const { rerender } = render(content());
    open("Remove Cover");
    await confirm("Remove Cover");
    expect(removeCover).not.toHaveBeenCalled();
    rerender(content("Lake weekend", "v2"));
    typeWord("Lake weekend");
    await confirm("Remove Cover");
    expect(removeCover).toHaveBeenCalledWith({ eventId: "e1", coverVersion: "v1" });
    expect(toast).toHaveBeenCalledExactlyOnceWith({ message: "“Lake weekend” has no cover now." });
    rerender(content("Lake weekend", null));
    expect(screen.queryByRole("button", { name: "Remove Cover" })).toBeNull();
    expect(document.activeElement!.textContent).toContain("The event has no cover.");
  });
});
