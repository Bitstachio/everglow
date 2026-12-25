import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "@/components/ui/dialog";
import { stubDialog } from "@/testing/stub-dialog";

let resize = () => {};
const size = (content: number, room: number) => {
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(content);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(room);
  act(() => resize());
};

beforeAll(stubDialog);
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(onResize: () => void) {
        resize = onResize;
      }
      observe = () => {};
      disconnect = () => {};
    },
  );
  render(
    <Dialog title="Suspend Event" about="“Lake weekend”" footer={<button>Cancel</button>} onClose={() => {}}>
      <p>Its photos are hidden.</p>
    </Dialog>,
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Dialog", () => {
  it("has a named stop for the keyboard only while its text doesn't fit", () => {
    size(300, 300);
    expect(screen.queryByRole("region")).toBeNull();
    size(500, 300);
    expect(screen.getByRole("region", { name: "Suspend Event" }).tabIndex).toBe(0);
    size(500, 500);
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("is still described by all of its text when it scrolls, and leaves the focus where it is", () => {
    screen.getByRole("button", { name: "Cancel" }).focus();
    size(500, 300);
    expect(
      screen.getByRole("dialog", { description: "Suspend Event “Lake weekend” Its photos are hidden." }),
    ).toBeDefined();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
  });
});
