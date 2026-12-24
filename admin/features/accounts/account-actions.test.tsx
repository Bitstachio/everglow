import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AccountActions } from "@/features/accounts/account-actions";
import { liftSuspension, suspendAccount } from "@/features/accounts/actions";
import { stubDialog } from "@/testing/stub-dialog";
import { SESSION_OVER } from "@/lib/auth/session-over";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/toast", () => ({ useToast: () => toast }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/features/accounts/actions", () => ({ liftSuspension: vi.fn(), suspendAccount: vi.fn() }));

const AT = "2026-12-20T15:00:00.123Z";
const actions = (isSuspended: boolean) => (
  <AccountActions
    userId="a1"
    suspendedAt={isSuspended ? AT : null}
    person="Petra Lund (@petra.lund)"
    name="@petra.lund"
    suspension={["They are out."]}
    lifting={["They are back."]}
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
    expect(buttons()).toEqual([label]);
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
    expect(buttons()).not.toEqual([label]);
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
});
