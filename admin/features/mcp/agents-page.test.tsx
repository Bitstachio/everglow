import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentsLoading } from "@/features/mcp/agents-loading";
import { RevokeButton } from "@/features/mcp/revoke-button";
import { stopAgent } from "@/features/work/actions";
import { DoneCard } from "@/features/work/done-card";
import { describeRefusal } from "@/features/work/refusals";
import { stubDialog } from "@/testing/stub-dialog";

let address = "";
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(address),
}));
vi.mock("@/features/work/actions", () => ({ stopAgent: vi.fn() }));

beforeAll(stubDialog);
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

const press = (name: string) => act(async () => fireEvent.click(screen.getByRole("button", { name })));

describe("Revoke", () => {
  const show = () => {
    const card = (hasAgent: boolean) => (
      <DoneCard id="agents" title="Agents">
        {hasAgent && <RevokeButton id="c1" name="Claude on Laptop, for Sam Reyes" />}
      </DoneCard>
    );
    const { rerender } = render(card(true));
    return { leave: () => rerender(card(false)) };
  };

  it("asks first, says which agent, and says that it worked when the row is gone", async () => {
    vi.mocked(stopAgent).mockResolvedValue({ saved: null });
    const { leave } = show();
    await press("Revoke Claude on Laptop, for Sam Reyes");
    expect(stopAgent).not.toHaveBeenCalled();
    const { textContent } = screen.getByRole("dialog");
    expect(textContent).toContain("Claude on Laptop, for Sam Reyes");
    expect(textContent).toContain("It stops at once");

    await press("Revoke Agent");
    expect(stopAgent).toHaveBeenCalledExactlyOnceWith("c1");
    leave();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Agent revoked");
    // The button is gone, so the focus goes to the card and not to the top of the page.
    expect(document.activeElement?.id).toBe("agents");
  });

  it("no longer says that the last agent was revoked when the next one isn't", async () => {
    vi.mocked(stopAgent).mockResolvedValueOnce({ saved: null });
    show();
    await press("Revoke Claude on Laptop, for Sam Reyes");
    await press("Revoke Agent");
    expect(screen.getByRole("status").textContent).toBe("Agent revoked");

    vi.mocked(stopAgent).mockRejectedValue(new Error("lost"));
    await press("Revoke Claude on Laptop, for Sam Reyes");
    await press("Revoke Agent");
    expect(screen.queryByText("Agent revoked")).toBeNull();
    // Clearing it doesn't take the focus out of the dialog, or to the card.
    expect(document.activeElement?.id).not.toBe("agents");
  });

  it.each([
    [
      "a refusal",
      () => vi.mocked(stopAgent).mockResolvedValue({ refusal: describeRefusal({ code: "NOT_FOUND", fields: [] }) }),
    ],
    ["a lost answer", () => vi.mocked(stopAgent).mockRejectedValue(new Error("lost"))],
  ])("keeps the question open after %s", async (_name, answer) => {
    answer();
    show();
    await press("Revoke Claude on Laptop, for Sam Reyes");
    await press("Revoke Agent");
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).not.toBe("");
    expect(screen.queryByText("Agent revoked")).toBeNull();
  });
});

describe("the page before its agents are there", () => {
  it.each([
    ["", "Connected", "Action"],
    ["show=ended", "Ended", "Ended"],
  ])("with %j already shows the tab, its columns and the tools", (query, tab, column) => {
    address = query;
    render(<AgentsLoading />);
    expect(screen.getByRole("link", { name: tab }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Agents");
    expect(screen.getByText("Loading Agents")).toBeTruthy();
    expect(screen.getAllByText(column).length).toBeGreaterThan(0);
    for (const tool of ["search_issues", "create_issue"]) expect(screen.getByText(tool)).toBeTruthy();
  });
});
