import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { suspendReportedEvent } from "@/features/events/actions";
import { decideReport } from "@/features/reports/actions";
import { DecisionForm } from "@/features/reports/decision-form";
import { verdictsFor } from "@/features/reports/verdicts";
import { sampleReport } from "@/testing/sample-report";
import { stubDialog, typeWord } from "@/testing/stub-dialog";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/toast", () => ({ useToast: () => toast }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/features/reports/actions", () => ({ decideReport: vi.fn() }));
vi.mock("@/features/events/actions", () => ({ suspendReportedEvent: vi.fn() }));

const form = (changes: Parameters<typeof sampleReport>[0] = {}, closing: string | null = null) => {
  const report = sampleReport(changes);
  return (
    <DecisionForm
      reportId={report.id}
      eventId={report.eventId}
      about="Photo by @petra.lund in “Lake weekend”"
      verdicts={closing ? [] : verdictsFor(report, 0)}
      closing={closing}
    />
  );
};
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const confirm = (name: string) =>
  act(async () => void fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name })));

beforeAll(stubDialog);
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("DecisionForm", () => {
  it("leads to the event when its review can go on after a cover was removed", () => {
    const closed = (props: object) => (
      <DecisionForm reportId="r1" eventId="e1" about="“Lake weekend”" verdicts={[]} closing="Removed." {...props} />
    );
    const { rerender } = render(closed({ leavesReview: true }));
    expect(screen.getByRole("link", { name: "View Event" }).getAttribute("href")).toBe("/events/e1");
    for (const props of [{}, { leavesReview: true, eventId: null }]) {
      rerender(closed(props));
      expect(screen.queryByRole("link", { name: "View Event" })).toBeNull();
    }
  });

  it("does nothing on the first click, and what was chosen on the second", async () => {
    vi.mocked(decideReport).mockResolvedValue(null);
    render(form());
    fireEvent.click(screen.getByRole("radio", { name: /^Dismiss Report/ }));
    click("Dismiss Report");
    expect(decideReport).not.toHaveBeenCalled();
    await confirm("Dismiss Report");
    expect(decideReport).toHaveBeenCalledWith({
      reportId: sampleReport().id,
      action: "DISMISS",
      // Every digit of the time, or the API takes this report for a newer one.
      shown: { loss: { photos: 0, event: false }, newestTargetReportAt: "2026-12-17T10:12:00.123Z" },
    });
    expect(toast).toHaveBeenCalledExactlyOnceWith({
      message: "The report on the photo by @petra.lund is dismissed.",
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("dismisses a report that keeps photos only once the word is typed", async () => {
    vi.mocked(decideReport).mockResolvedValue(null);
    render(form({ targetType: "EVENT", reason: "SPAM", lossIfDismissed: { photos: 14, event: false } }));
    fireEvent.click(screen.getByRole("radio", { name: /^Dismiss Report.*14 photos/ }));
    click("Dismiss Report");
    expect(screen.getByRole("dialog").textContent).toContain("14 photos in “Lake weekend” are deleted for good");
    await confirm("Dismiss Report");
    expect(decideReport).not.toHaveBeenCalled();
    typeWord("lake weekend");
    await confirm("Dismiss Report");
    expect(decideReport).toHaveBeenCalledWith({
      reportId: sampleReport().id,
      action: "DISMISS",
      shown: { loss: { photos: 14, event: false }, newestTargetReportAt: "2026-12-17T10:12:00.123Z" },
    });
  });

  it("warns before a dismissal when nobody knows how many photos go", async () => {
    vi.mocked(decideReport).mockResolvedValue(null);
    render(form({ lossIfDismissed: null }));
    fireEvent.click(screen.getByRole("radio", { name: /^Dismiss Report/ }));
    click("Dismiss Report");
    expect(screen.getByRole("dialog").textContent).toContain("Photos May Be Deleted");
    expect(screen.queryByRole("textbox")).toBeNull();
    await confirm("Dismiss Report");
    expect(decideReport).toHaveBeenCalledOnce();
  });

  it("asks what happens to a member's other photos", async () => {
    vi.mocked(decideReport).mockResolvedValue(null);
    render(form({ targetType: "MEMBER", reason: "SPAM", photoId: null }));
    click("Remove Member");
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /^Delete Photos/ }));
    // The ban can be lifted.
    expect(screen.getByText(/can’t be undone/).textContent).toBe("The deletion can’t be undone.");
    await confirm("Remove Member");
    expect(decideReport).not.toHaveBeenCalled();
    typeWord("Petra.Lund");
    await confirm("Remove Member");
    expect(decideReport).toHaveBeenCalledWith({
      reportId: sampleReport().id,
      action: "REMOVE_MEMBER",
      photos: "DELETE",
    });
  });

  it("suspends the event for a report about it", async () => {
    vi.mocked(suspendReportedEvent).mockResolvedValue(null);
    render(form({ targetType: "EVENT", reason: "SPAM" }));
    click("Suspend Event");
    await confirm("Suspend Event");
    expect(suspendReportedEvent).toHaveBeenCalledWith({ eventId: sampleReport().eventId });
  });

  it("doesn't claim that nothing happened when the answer is lost", async () => {
    vi.mocked(decideReport).mockRejectedValue(new TypeError("failed"));
    render(form());
    click("Remove Photo");
    typeWord("petra.lund");
    await confirm("Remove Photo");
    expect(screen.getByRole("alert").textContent).toContain("may or may not");
    expect(toast).not.toHaveBeenCalled();
  });

  it("still says why nothing happened when the page behind it shows the report as closed", async () => {
    vi.mocked(decideReport).mockResolvedValue({ message: "Someone else closed it.", next: "reload" });
    const { rerender } = render(form());
    click("Remove Photo");
    typeWord("petra.lund");
    await confirm("Remove Photo");
    rerender(form({}, "Dismissed by a moderator."));
    expect(screen.getByRole("alert").textContent).toBe("Someone else closed it.");
  });

  it("puts the focus on the outcome once the report has closed", () => {
    const { rerender } = render(form());
    rerender(form({}, "Photo removed by you."));
    expect(document.activeElement!.textContent).toContain("Report Closed: Photo removed by you.");
  });

  it("leaves the focus alone on a report that was closed before", () => {
    render(form({}, "Dismissed by a moderator."));
    expect(document.activeElement).toBe(document.body);
  });
});
