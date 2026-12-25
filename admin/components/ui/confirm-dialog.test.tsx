import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog, LONGEST_WAIT_MS, type Refusal } from "@/components/ui/confirm-dialog";
import { SelectField, TextField } from "@/components/ui/field";
import { LostAnswerProvider } from "@/components/ui/lost-answer";
import { stubDialog, typeWord } from "@/testing/stub-dialog";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const onClose = vi.fn();
const onConfirm = vi.fn<(fields: FormData) => Promise<Refusal | null>>();

const suspend = (finalWord: string | null = null, field?: ReactNode) => (
  <ConfirmDialog
    title="Suspend Event"
    about="“Lake weekend”"
    action="Suspend Event"
    finalWord={finalWord}
    onConfirm={onConfirm}
    onClose={onClose}
  >
    <p>Its photos are hidden.</p>
    {field ?? <TextField label="Why" name="why" defaultValue="Spam" hint="One line." />}
  </ConfirmDialog>
);
const open = (...options: Parameters<typeof suspend>) => render(suspend(...options));
const button = (name: string) => screen.queryByRole("button", { name });
const confirm = () => act(async () => void fireEvent.click(button("Suspend Event")!));

beforeAll(stubDialog);

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("ConfirmDialog", () => {
  it("does nothing until the second click, then hands over the fields and closes", async () => {
    onConfirm.mockResolvedValue(null);
    open();
    expect(screen.getByRole("dialog", { name: "Suspend Event" })).toBeDefined();
    expect(screen.getByRole("textbox", { name: "Why", description: "One line." })).toBeDefined();
    expect(onConfirm).not.toHaveBeenCalled();
    await confirm();
    expect(onConfirm.mock.calls[0]![0].get("why")).toBe("Spam");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says who or what it is about, and starts on Cancel", () => {
    open();
    expect(screen.getByRole("dialog", { description: /“Lake weekend” Its photos are hidden/ })).toBeDefined();
    expect(document.activeElement).toBe(button("Cancel"));
  });

  it("ignores the second click of the double click that opened it", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    onConfirm.mockResolvedValue(null);
    open();
    now.mockReturnValue(1_300);
    await confirm();
    expect(onConfirm).not.toHaveBeenCalled();
    now.mockReturnValue(2_000);
    await confirm();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    now.mockRestore();
  });

  const inputs = ["text", "search", "email", "url", "tel", "number", "password", "date", "time", "datetime-local"];
  const fields: [string, ReactNode][] = [
    ...[...inputs, "month", "week", "color", "range", "file", "checkbox", "radio", "submit", "image"].map(
      (type): [string, ReactNode] => [`an input of type ${type}`, <input key={type} type={type} aria-label="Field" />],
    ),
    ["a list", <SelectField key="list" label="Field" options={[{ value: "SPAM", label: "Spam" }]} />],
    ["a text of several lines", <textarea key="text" aria-label="Field" />],
    ["a button inside", <button key="button" aria-label="Field" />],
  ];

  // The tests' DOM doesn't submit a form for Enter, as browsers do. So this asks for what the browser would do then.
  it.each(fields)("sends nothing when %s submits the form, and does with the button", async (_name, field) => {
    onConfirm.mockResolvedValue(null);
    open(null, field);
    const form = screen.getByLabelText<HTMLInputElement>("Field").form!;
    fireEvent.keyDown(screen.getByLabelText("Field"), { key: "Enter" });
    expect(fireEvent.submit(form)).toBe(false);
    await act(async () => form.requestSubmit());
    expect(onConfirm).not.toHaveBeenCalled();
    await confirm();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("still waits for a field that has to be filled in", async () => {
    open(null, <TextField label="Why" name="why" required />);
    await confirm();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("leaves a key that is held without effect", () => {
    open();
    expect(fireEvent.keyDown(button("Cancel")!, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(button("Cancel")!, { key: "Enter" })).toBe(true);
  });

  it("waits for the word before something that can't be undone", async () => {
    onConfirm.mockResolvedValue(null);
    open("Lake weekend");
    expect(screen.getByRole("dialog", { description: /This can’t be undone/ })).toBeDefined();
    typeWord("Lake");
    await confirm();
    expect((button("Suspend Event") as HTMLButtonElement).disabled).toBe(true);
    expect(onConfirm).not.toHaveBeenCalled();
    typeWord(" lake WEEKEND ");
    await confirm();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("calls only the deletion final when the action itself can be undone", () => {
    render(
      <ConfirmDialog
        title="Restore Event"
        about="“Lake weekend”"
        action="Restore Event"
        finalWord="Lake weekend"
        isOnlyDeletionFinal
        onConfirm={onConfirm}
        onClose={onClose}
      >
        <p>Its photos are deleted.</p>
      </ConfirmDialog>,
    );
    expect(screen.getByText(/can’t be undone/).textContent).toBe("The deletion can’t be undone.");
  });

  it("Cancel and Escape do nothing but close", () => {
    open();
    fireEvent.click(button("Cancel")!);
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("can't be sent twice or closed while it is under way", async () => {
    let finish: (value: null) => void = () => {};
    onConfirm.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    open();
    await confirm();
    fireEvent.click(button("Working…")!);
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    // Looks disabled, but isn't, or it would lose the keyboard's place.
    expect(button("Working…")!.ariaDisabled).toBe("true");
    expect((button("Working…") as HTMLButtonElement).disabled).toBe(false);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => finish(null));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open with the reason, and offers only what can help", async () => {
    onConfirm.mockResolvedValue({ message: "Try again in a minute.", next: "retry" });
    open();
    await confirm();
    expect(screen.getByRole("alert").textContent).toBe("Try again in a minute.");
    expect(onClose).not.toHaveBeenCalled();

    onConfirm.mockResolvedValue({ message: "Someone closed it first.", next: "reload" });
    await confirm();
    expect(button("Suspend Event")).toBeNull();
    fireEvent.click(button("Reload Page")!);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["retry", "Suspend Event"],
    ["stop", "Close"],
    ["reload", "Close"],
  ] as const)("keeps the keyboard's place when it was refused: %s", async (next, focused) => {
    onConfirm.mockResolvedValue({ message: "It didn't work.", next });
    open();
    button("Suspend Event")!.focus();
    await confirm();
    expect(document.activeElement).toBe(button(focused));
  });

  it("stays when the browser closes it while it is under way", async () => {
    onConfirm.mockReturnValue(new Promise(() => {}));
    open();
    const dialog = screen.getByRole<HTMLDialogElement>("dialog");
    expect(dialog.getAttribute("closedby")).toBeNull();
    await confirm();
    expect(dialog.getAttribute("closedby")).toBe("none");
    dialog.open = false;
    fireEvent(dialog, new Event("close"));
    expect(dialog.open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("no answer at all", () => {
  let answer: (value: Refusal | null) => void = () => {};
  const alert = () => screen.queryByRole("alert")?.textContent;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onConfirm.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    open();
    await confirm();
    act(() => vi.advanceTimersByTime(LONGEST_WAIT_MS - 1));
    expect(button("Working…")).not.toBeNull();
    act(() => vi.advanceTimersByTime(1));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("lets go of the dialog in the end, and offers to look instead of sending again", () => {
    expect(alert()).toMatch(/no answer, so this may or may not have happened/);
    expect(screen.getByRole("dialog").getAttribute("closedby")).toBeNull();
    expect(button("Suspend Event")).toBeNull();
    fireEvent.click(button("Close")!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("still takes the answer that comes later", async () => {
    await act(async () => answer({ message: "They are a moderator.", next: "stop" }));
    expect(alert()).toBe("They are a moderator.");
  });

  it("closes when it turns out to have worked", async () => {
    await act(async () => answer(null));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("a refusal whose page is gone", () => {
  const page = (content: ReactNode) => <LostAnswerProvider>{content}</LostAnswerProvider>;
  const refused: Refusal = { message: "This may or may not have happened.", next: "reload" };
  const lost = () => screen.queryByRole("dialog", { name: "What Became of “Suspend Event”" });

  afterEach(() => window.history.replaceState(null, "", "/"));

  it("is said by itself when it comes afterwards, and stays until it is closed", async () => {
    let answer: (value: Refusal) => void = () => {};
    onConfirm.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { rerender } = render(page(suspend()));
    await confirm();
    rerender(page(<p>This page didn’t load</p>));
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => answer(refused));
    expect(lost()!.textContent).toContain("“Lake weekend”This may or may not have happened.");
    expect(button("Reload Page")).not.toBeNull();
    fireEvent.click(button("Close")!);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is said again when the page goes away before anyone has closed it", async () => {
    onConfirm.mockResolvedValue(refused);
    const { rerender } = render(page(suspend()));
    await confirm();
    expect(lost()).toBeNull();
    rerender(page(null));
    expect(lost()).not.toBeNull();
  });

  it.each([
    [
      "This may or may not have happened. Reload to see before you try again.",
      "This may or may not have happened. Go back to see before you try again.",
    ],
    [
      "Reload Kim (@kim) changed this, so yours wasn’t done. Reload to see how it is now, then decide again.",
      "Reload Kim (@kim) changed this, so yours wasn’t done. Go back to see how it is now, then decide again.",
    ],
  ])("says to go back, as its button does, when they are on another page: %s", async (message, said) => {
    onConfirm.mockResolvedValue({ message, next: "reload" });
    const { rerender } = render(page(suspend()));
    await confirm();
    window.history.pushState(null, "", "/reports");
    rerender(page(<p>Reports</p>));
    expect(lost()!.textContent).toContain(said);
    expect(button("Go Back to Page")).not.toBeNull();
    expect(button("Reload Page")).toBeNull();
  });

  it("isn't said again once it was closed, nor when it worked", async () => {
    onConfirm.mockResolvedValueOnce(refused).mockResolvedValueOnce(null);
    const { rerender } = render(page(suspend()));
    await confirm();
    fireEvent.click(button("Close")!);
    rerender(page(null));
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(page(suspend()));
    await confirm();
    rerender(page(null));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
