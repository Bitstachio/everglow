import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { suspendAccount } from "@/features/accounts/actions";
import { EMPTY_EVENT_GOES } from "@/features/events/empty-event";
import { GoFurther } from "@/features/reports/go-further";
import { sampleReport } from "@/testing/sample-report";
import { stubDialog } from "@/testing/stub-dialog";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/toast", () => ({ useToast: () => toast }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/features/accounts/actions", () => ({ suspendAccount: vi.fn() }));
vi.mock("@/features/events/actions", () => ({ suspendReportedEvent: vi.fn() }));

const show = (changes: Parameters<typeof sampleReport>[0] = {}) =>
  render(<GoFurther report={sampleReport(changes)} now={0} />);
const buttons = () => screen.queryAllByRole("button").map((button) => button.textContent);
const { evidence } = sampleReport();

beforeAll(stubDialog);
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("GoFurther", () => {
  it.each([
    ["a photo", {}, ["Suspend @petra.lund", "Suspend Event"]],
    ["an event, whose suspension is a verdict", { targetType: "EVENT", reason: "SPAM" }, ["Suspend @petra.lund"]],
    ["a cover", { targetType: "EVENT" }, ["Suspend @petra.lund", "Suspend Event"]],
    ["a deleted account", { reportedUserId: null }, ["Suspend Event"]],
    [
      "an account with no username",
      { evidence: { ...evidence!, subjectUsername: null } },
      ["Suspend Account", "Suspend Event"],
    ],
    ["nobody and nothing left", { reportedUserId: null, eventId: null, status: "TARGET_GONE" }, []],
  ] as const)("offers what can be suspended for %s", (_name, changes, expected) => {
    show(changes);
    expect(buttons()).toEqual(expected);
  });

  it.each([
    ["a member, for child safety", { targetType: "MEMBER", photoId: null, reason: "CHILD_SAFETY" }, true],
    ["a member, for something else", { targetType: "MEMBER", photoId: null, reason: "SPAM" }, false],
    ["a closed one", { targetType: "MEMBER", photoId: null, reason: "CHILD_SAFETY", status: "ACTIONED" }, false],
  ] as const)("says whether this report is still to uphold after a suspension: %s", (_name, changes, stays) => {
    show(changes);
    fireEvent.click(screen.getByRole("button", { name: "Suspend @petra.lund" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(/close as upheld, except those for child safety/)).toBeDefined();
    expect(dialog.queryByText("This report stays open. Uphold it afterwards.") !== null).toBe(stays);
  });

  it("asks to decide about a member's picture before their account is suspended", () => {
    show({ targetType: "MEMBER", photoId: null });
    fireEvent.click(screen.getByRole("button", { name: "Suspend @petra.lund" }));
    expect(within(screen.getByRole("dialog")).getByText(/Decide this report first/)).toBeDefined();
  });

  it("asks first, warns that this report stays open, and says when it is done", async () => {
    vi.mocked(suspendAccount).mockResolvedValue(null);
    show();
    fireEvent.click(screen.getByRole("button", { name: "Suspend @petra.lund" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(/It stays open/)).toBeDefined();
    expect(dialog.getByText(EMPTY_EVENT_GOES)).toBeDefined();
    expect(suspendAccount).not.toHaveBeenCalled();
    await act(async () => void fireEvent.click(dialog.getByRole("button", { name: "Suspend @petra.lund" })));
    expect(suspendAccount).toHaveBeenCalledWith({ userId: sampleReport().reportedUserId });
    expect(toast).toHaveBeenCalledExactlyOnceWith({ message: "@petra.lund is suspended." });
    // The report doesn't say so, and the toast goes.
    expect(document.activeElement!.textContent).toBe("@petra.lund is suspended.");
    expect(buttons()).toEqual(["Suspend Event"]);
  });
});
