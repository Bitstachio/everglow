import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectForm } from "@/features/mcp/connect-form";
import { connectOwnAgent } from "@/features/work/actions";
import { describeRefusal, NO_ANSWER } from "@/features/work/refusals";

vi.mock("@/features/work/actions", () => ({ connectOwnAgent: vi.fn() }));

const KEY = "everglow_agent_made-up";
const ADDRESS = "https://admin.example.com/mcp";

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  vi.mocked(connectOwnAgent).mockResolvedValue({ saved: KEY });
});
afterEach(cleanup);

const connect = async (label = "Work laptop") => {
  fireEvent.change(screen.getByLabelText("Where It Runs"), { target: { value: label } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Connect Agent" })));
};
const isShown = (text: string) => (document.body.textContent ?? "").includes(text);

describe("connecting an agent", () => {
  it("gives as little as possible unless someone chooses more", async () => {
    render(<ConnectForm address={ADDRESS} memberId="sam" />);
    await connect();
    expect(connectOwnAgent).toHaveBeenCalledExactlyOnceWith(
      {
        agent: "CLAUDE",
        label: "Work laptop",
        canWrite: false,
        days: 30,
      },
      expect.any(String),
    );
  });

  it.each([
    ["Claude Code", "claude mcp add"],
    ["Cursor", '"mcpServers"'],
    ["Another Tool", ADDRESS],
  ])("shows the key once, with the steps for %s", async (agent, step) => {
    render(<ConnectForm address={ADDRESS} memberId="sam" />);
    fireEvent.click(screen.getByLabelText(agent));
    fireEvent.click(screen.getByLabelText(/^Read and Write/));
    await connect();
    expect(connectOwnAgent).toHaveBeenCalledWith(expect.objectContaining({ canWrite: true }), expect.any(String));
    expect(isShown(`export EVERGLOW_WORK_KEY=${KEY}`)).toBe(true);
    expect(isShown(step)).toBe(true);
    expect(isShown("Never put the key in a project’s files")).toBe(true);
    // Only the line for the shell has the key.
    expect(document.body.textContent?.split(KEY)).toHaveLength(2);
    expect(screen.queryByLabelText("Where It Runs")).toBeNull();
    expect(document.activeElement?.textContent).toContain("Copy the key now");
  });

  it("says what is wrong, and keeps what was typed", async () => {
    vi.mocked(connectOwnAgent).mockResolvedValue({
      refusal: describeRefusal({ code: "INVALID_INPUT", fields: ["label"] }),
    });
    render(<ConnectForm address={ADDRESS} memberId="sam" />);
    await connect("   ");
    const field = screen.getByLabelText<HTMLInputElement>("Where It Runs");
    expect(field.value).toBe("   ");
    expect(document.activeElement).toBe(field);
    expect(isShown("in 1 to 60 characters")).toBe(true);
  });

  it("asks for the same key when the answer is lost, with nothing changed meanwhile", async () => {
    vi.mocked(connectOwnAgent).mockRejectedValueOnce(new Error("lost"));
    render(<ConnectForm address={ADDRESS} memberId="sam" />);
    await connect();
    expect(screen.getByRole("alert").textContent).toContain("you get its key, and never a second one");
    fireEvent.click(screen.getByLabelText(/^Read and Write/));
    await connect("Something else");
    const [first, second] = vi.mocked(connectOwnAgent).mock.calls;
    expect(second).toEqual(first);
    expect(isShown(`export EVERGLOW_WORK_KEY=${KEY}`)).toBe(true);
    expect(sessionStorage.length).toBe(0);
  });

  it("keeps what was chosen through a reload, until it is connected", async () => {
    vi.mocked(connectOwnAgent).mockResolvedValueOnce({ refusal: NO_ANSWER["new-version"] });
    const page = render(<ConnectForm address={ADDRESS} memberId="sam" />);
    fireEvent.click(screen.getByLabelText("Cursor"));
    fireEvent.click(screen.getByLabelText(/^Read and Write/));
    await connect();
    expect(screen.getByRole("alert").textContent).toContain("nothing was saved");
    page.unmount();
    render(<ConnectForm address={ADDRESS} memberId="sam" />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Connect Agent" })));
    const [first, second] = vi.mocked(connectOwnAgent).mock.calls;
    expect(second).toEqual(first);
    expect(isShown('"mcpServers"')).toBe(true);
    expect(sessionStorage.length).toBe(0);
  });

  it("says what to do with an agent that a page before this one connected", async () => {
    vi.mocked(connectOwnAgent).mockResolvedValue({
      refusal: describeRefusal({ code: "ALREADY_CONNECTED", fields: [] }),
    });
    render(<ConnectForm address={ADDRESS} memberId="sam" />);
    await connect();
    expect(screen.getByRole("alert").textContent).toContain("Revoke that one on the Agents page");
    await connect();
    const keys = vi.mocked(connectOwnAgent).mock.calls.map(([, key]) => key);
    expect(keys[1]).not.toBe(keys[0]);
  });
});
