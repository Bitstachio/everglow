import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "@/components/ui/toast";

type Sent = Parameters<ReturnType<typeof useToast>>[0];

let next: Sent;

const Sender = () => {
  const toast = useToast();
  return <button onClick={() => toast(next)}>Send</button>;
};

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const region = () => screen.getByRole("region", { name: "Notifications" });
const messages = () => [...region().querySelectorAll("p")].map((message) => message.textContent);
const closeButtons = () => within(region()).getAllByRole("button", { name: "Close Notification" });

const send = (toast: Sent) => {
  next = toast;
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  wait(100);
};

beforeEach(() => {
  vi.useFakeTimers();
  render(
    <ToastProvider>
      <Sender />
    </ToastProvider>,
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.querySelectorAll("dialog").forEach((dialog) => dialog.remove());
});

describe("a toast", () => {
  it("is added to a polite region that was there before it, and goes after six seconds", () => {
    expect(region().getAttribute("aria-live")).toBe("polite");
    expect(messages()).toEqual([]);
    send({ message: "Account suspended." });
    expect(messages()).toEqual(["Account suspended."]);
    wait(5900);
    expect(messages()).toHaveLength(1);
    wait(100);
    expect(messages()).toEqual([]);
  });

  it("waits until no dialog is open", () => {
    const dialog = document.body.appendChild(document.createElement("dialog"));
    dialog.setAttribute("open", "");
    send({ message: "Account suspended." });
    wait(10_000);
    expect(messages()).toEqual([]);
    dialog.remove();
    wait(100);
    expect(messages()).toEqual(["Account suspended."]);
  });

  it.each([
    ["the pointer is on it", () => fireEvent.pointerOver(closeButtons()[0]!), () => fireEvent.pointerLeave(region())],
    ["the focus is on it", () => act(() => closeButtons()[0]!.focus()), () => act(() => closeButtons()[0]!.blur())],
    [
      "the tab is hidden",
      () => {
        vi.spyOn(document, "hidden", "get").mockReturnValue(true);
        fireEvent(document, new Event("visibilitychange"));
      },
      () => {
        vi.spyOn(document, "hidden", "get").mockReturnValue(false);
        fireEvent(document, new Event("visibilitychange"));
      },
    ],
  ])("doesn't run out while %s, and then has the time it had left", (_name, hold, release) => {
    send({ message: "Account suspended." });
    wait(4000);
    hold();
    wait(60_000);
    expect(messages()).toHaveLength(1);
    release();
    wait(1900);
    expect(messages()).toHaveLength(1);
    wait(100);
    expect(messages()).toEqual([]);
  });

  it("shows three at most, the newest first, and drops one with an action last", () => {
    send({ message: "One", action: { label: "View Report", href: "/reports/1" } });
    ["Two", "Three", "Four"].forEach((message) => send({ message }));
    expect(messages()).toEqual(["Four", "Three", "One"]);
  });

  it("stays when it has an action, and closes once that is chosen", () => {
    const undo = vi.fn();
    send({ message: "Issue closed.", action: { label: "Undo", onClick: undo } });
    wait(60_000);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledOnce();
    expect(messages()).toEqual([]);
  });

  it("never takes the focus, and gives it back when it is closed", () => {
    const sender = screen.getByRole("button", { name: "Send" });
    act(() => sender.focus());
    send({ message: "Account suspended." });
    expect(document.activeElement).toBe(sender);
    send({ message: "Event suspended." });
    act(() => closeButtons()[0]!.focus());
    fireEvent.click(closeButtons()[0]!);
    expect(document.activeElement).toBe(sender);
    // The one that is left runs out as if nothing had held it.
    expect(messages()).toEqual(["Account suspended."]);
    wait(6000);
    expect(messages()).toEqual([]);
  });
});
