import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoadBoundary } from "@/components/ui/load-boundary";
import { LoadedAt } from "@/components/ui/loaded-at";
import { RetryButton } from "@/components/ui/retry-button";
import { ApiError } from "@/lib/api/api-error";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  refresh.mockReset();
});

const Broken = (): never => {
  throw new Error("down");
};

describe("LoadBoundary", () => {
  it("says what is missing, and leaves the rest of the page alone", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <>
        <p>The rest</p>
        <LoadBoundary what="The things">
          <Broken />
        </LoadBoundary>
      </>,
    );
    expect(screen.getByText("The rest")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("The things didn’t load.");
    expect(screen.getByRole("button", { name: "Try Again" })).toBeTruthy();
  });
});

describe("LoadBoundary, when the API was asked too often", () => {
  it("says when to try again", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Refused = (): never => {
      throw new ApiError({ code: "RATE_LIMIT_EXCEEDED", status: 429, retryAfter: 90 });
    };
    render(
      <LoadBoundary what="The things">
        <Refused />
      </LoadBoundary>,
    );
    expect(screen.getByRole("alert").textContent).toContain("Try again in 2 minutes.");
  });
});

describe("RetryButton", () => {
  it("says that it is working, and can't be pressed twice", async () => {
    let finish = () => {};
    const retry = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    render(<RetryButton retry={retry} />);

    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    const button = screen.getByRole("button", { name: "Trying…" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    expect(retry).toHaveBeenCalledTimes(1);

    await act(async () => finish());
    expect(screen.getByRole("button", { name: "Try Again" }).getAttribute("aria-disabled")).toBeNull();
  });
});

describe("the focus after a retry that worked", () => {
  it("is right before the part that loaded, not at the top of the page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isDown = true;
    const Part = () => {
      if (isDown) throw new Error("down");
      return <a href="/things/1">First Thing</a>;
    };
    render(
      <main tabIndex={-1}>
        <LoadBoundary what="The things">
          <Part />
        </LoadBoundary>
      </main>,
    );
    const button = screen.getByRole("button", { name: "Try Again" });
    button.focus();
    isDown = false;
    await act(async () => fireEvent.click(button));
    expect(document.activeElement?.nextElementSibling).toBe(screen.getByRole("link", { name: "First Thing" }));
  });

  it("is on the card, when the card stays", async () => {
    const card = (isLoaded: boolean) => (
      <section data-testid="card">{isLoaded ? <p>12</p> : <RetryButton retry={() => {}} />}</section>
    );
    const { rerender } = render(card(false));
    screen.getByRole("button", { name: "Try Again" }).focus();
    await act(async () => rerender(card(true)));
    expect(document.activeElement).toBe(screen.getByTestId("card"));
  });

  it("stays where someone has gone in the meantime", async () => {
    const page = (isLoaded: boolean) => (
      <main tabIndex={-1}>
        <button type="button">Elsewhere</button>
        {!isLoaded && <RetryButton retry={() => {}} />}
      </main>
    );
    const { rerender } = render(page(false));
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    await act(async () => rerender(page(true)));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Elsewhere" }));
  });
});

describe("LoadedAt", () => {
  it("loads again only when someone asks", () => {
    vi.useFakeTimers();
    render(<LoadedAt now={Date.now()} />);
    act(() => void vi.advanceTimersByTime(10 * 60_000));
    expect(screen.getByText("10 min ago")).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Refresh Page" }));
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
