import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AccountActions } from "@/features/accounts/account-actions";
import { deleteAccount, liftSuspension, suspendAccount } from "@/features/accounts/actions";
import { UNCERTAIN } from "@/features/changes/refusals";
import { stubDialog } from "@/testing/stub-dialog";
import { SESSION_OVER } from "@/lib/auth/session-over";

const [toast, replace] = vi.hoisted(() => [vi.fn(), vi.fn()]);
vi.mock("@/components/ui/toast", () => ({ useToast: () => toast }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ refresh: vi.fn(), replace }),
}));
vi.mock("@/features/accounts/actions", () => ({
  deleteAccount: vi.fn(),
  liftSuspension: vi.fn(),
  suspendAccount: vi.fn(),
}));

const AT = "2026-12-20T15:00:00.123Z";
const actions = (isSuspended: boolean, isBeingDeleted = false) => (
  <AccountActions
    userId="a1"
    suspendedAt={isSuspended ? AT : null}
    person="Petra Lund (@petra.lund)"
    name="@petra.lund"
    suspension={["They are out."]}
    lifting={["They are back."]}
    deletion={isBeingDeleted ? null : { texts: ["They lose it."], finalWord: "petra.lund" }}
  />
);
const buttons = () => screen.getAllByRole("button").map(({ textContent }) => textContent);
const confirm = (name: string) =>
  act(async () => void fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name })));

beforeAll(stubDialog);
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("AccountActions", () => {
  it.each([
    [false, "Suspend Account", suspendAccount, "They are out.", "@petra.lund is suspended."],
    [true, "Lift Suspension", liftSuspension, "They are back.", "@petra.lund is no longer suspended."],
  ])("asks, does it, and says so while the page changes (suspended: %s)", async (before, label, change, text, done) => {
    vi.mocked(change).mockResolvedValue(null);
    const { rerender } = render(actions(before));
    expect(buttons()).toEqual([label, "Delete Account"]);
    fireEvent.click(screen.getByRole("button", { name: label }));
    const dialog = within(screen.getByRole("dialog", { name: label }));
    expect(dialog.getByText("Petra Lund (@petra.lund)")).toBeDefined();
    expect(dialog.getByText(text)).toBeDefined();
    expect(change).not.toHaveBeenCalled();

    // The new page arrives with the answer, before the dialog has closed.
    vi.mocked(change).mockImplementation(async () => {
      rerender(actions(!before));
      return null;
    });
    await confirm(label);
    expect(change).toHaveBeenCalledWith({ userId: "a1", ...(before && { suspendedAt: AT }) });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(toast).toHaveBeenCalledExactlyOnceWith({ message: done });
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Account Status" }));
    expect(buttons()).not.toContain(label);
  });

  it("stays open and says why when it was refused", async () => {
    vi.mocked(suspendAccount).mockResolvedValue({ message: "This account belongs to a moderator.", next: "stop" });
    render(actions(false));
    fireEvent.click(screen.getByRole("button", { name: "Suspend Account" }));
    await confirm("Suspend Account");
    expect(screen.getByRole("alert").textContent).toBe("This account belongs to a moderator.");
    expect(toast).not.toHaveBeenCalled();
  });

  it("says to check first when the answer is lost", async () => {
    vi.mocked(suspendAccount).mockRejectedValue(new TypeError("failed"));
    render(actions(false));
    fireEvent.click(screen.getByRole("button", { name: "Suspend Account" }));
    await confirm("Suspend Account");
    expect(screen.getByRole("alert").textContent).toContain("Reload to see before you try again");
  });

  it("says that nothing was done when the sign-in ended, and does it after a new one", async () => {
    vi.mocked(suspendAccount).mockRejectedValueOnce(new Error(SESSION_OVER)).mockResolvedValueOnce(null);
    render(actions(false));
    fireEvent.click(screen.getByRole("button", { name: "Suspend Account" }));
    await confirm("Suspend Account");
    expect(screen.getByRole("alert").textContent).toContain("Your sign-in ended, so nothing was done");
    await confirm("Suspend Account");
    expect(toast).toHaveBeenCalledOnce();
  });

  it("says that nothing was done when the dashboard was updated meanwhile, and only offers to reload", async () => {
    vi.mocked(suspendAccount).mockRejectedValue(new UnrecognizedActionError("not found"));
    render(actions(false));
    fireEvent.click(screen.getByRole("button", { name: "Suspend Account" }));
    await confirm("Suspend Account");
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("alert").textContent).toContain("so nothing was done. Reload");
    expect(dialog.getByRole("button", { name: "Reload Page" })).toBeDefined();
    expect(dialog.queryByRole("button", { name: "Suspend Account" })).toBeNull();
  });

  describe("deleting", () => {
    const button = () =>
      within(screen.getByRole("dialog")).getByRole<HTMLButtonElement>("button", { name: "Delete Account" });
    const ask = () => {
      render(actions(false));
      fireEvent.click(screen.getByRole("button", { name: "Delete Account" }));
    };
    const type = () => fireEvent.change(screen.getByRole("textbox"), { target: { value: "petra.lund" } });
    const choose = (name: string) => fireEvent.click(screen.getByRole("radio", { name: new RegExp(name) }));

    const isLocked = () => screen.getByRole<HTMLFieldSetElement>("group", { name: /Their Photos/ }).disabled;

    it("waits for a choice about their photos and for their username", () => {
      ask();
      expect(screen.getAllByRole<HTMLInputElement>("radio").map(({ checked }) => checked)).toEqual([false, false]);
      type();
      expect(button().disabled).toBe(true);
      choose("Keep Their Photos");
      expect(button().disabled).toBe(false);
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "petra" } });
      expect(button().disabled).toBe(true);
      expect(deleteAccount).not.toHaveBeenCalled();
    });

    it.each([
      ["Keep Their Photos", "KEEP"],
      ["Delete Their Photos", "DELETE"],
    ])("does it, says so, and leaves the page: %s", async (choice, photos) => {
      vi.mocked(deleteAccount).mockResolvedValue(null);
      ask();
      expect(screen.getByText("They lose it.")).toBeDefined();
      expect(screen.getByText(/the email address they sign in with/)).toBeDefined();
      choose(choice);
      type();
      await confirm("Delete Account");
      expect(deleteAccount).toHaveBeenCalledExactlyOnceWith({ userId: "a1", photos });
      expect(toast).toHaveBeenCalledExactlyOnceWith({ message: "The account is being deleted." });
      expect(replace).toHaveBeenCalledExactlyOnceWith("/accounts");
    });

    it("stays on the page and says why when it was refused", async () => {
      vi.mocked(deleteAccount).mockResolvedValue({ message: "Nothing was changed.", next: "retry" });
      ask();
      choose("Keep Their Photos");
      type();
      await confirm("Delete Account");
      expect(screen.getByRole("alert").textContent).toBe("Nothing was changed.");
      expect(button().disabled).toBe(false);
      expect(isLocked()).toBe(false);
      expect(toast).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
    });

    it.each([
      ["Everglow failed", () => vi.mocked(deleteAccount).mockResolvedValueOnce(UNCERTAIN)],
      ["the answer got lost", () => vi.mocked(deleteAccount).mockRejectedValueOnce(new TypeError("failed"))],
    ])("can go on where it stopped, with what was chosen, when %s", async (_, fail) => {
      fail();
      vi.mocked(deleteAccount).mockResolvedValueOnce(null);
      ask();
      choose("Delete Their Photos");
      type();
      await confirm("Delete Account");
      expect(screen.getByRole("alert").textContent).toContain("Try again");
      // Everglow keeps the first choice, so changing it now would promise something else.
      expect(isLocked()).toBe(true);
      expect(replace).not.toHaveBeenCalled();
      await confirm("Delete Account");
      expect(vi.mocked(deleteAccount).mock.calls).toEqual(Array(2).fill([{ userId: "a1", photos: "DELETE" }]));
      expect(replace).toHaveBeenCalledExactlyOnceWith("/accounts");
    });

    it("keeps the choice from the moment it is sent, also when a second try is refused", async () => {
      let answer: (refusal: typeof UNCERTAIN) => void = () => {};
      vi.mocked(deleteAccount).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      vi.mocked(deleteAccount).mockResolvedValueOnce({ message: "Try again later.", next: "retry" });
      ask();
      choose("Keep Their Photos");
      type();
      await confirm("Delete Account");
      expect(isLocked()).toBe(true);
      await act(async () => answer(UNCERTAIN));
      await confirm("Delete Account");
      expect(screen.getByRole("alert").textContent).toBe("Try again later.");
      expect(isLocked()).toBe(true);
    });

    it("isn't offered for an account that is being deleted already", () => {
      render(actions(false, true));
      expect(buttons()).toEqual(["Suspend Account"]);
    });
  });
});
