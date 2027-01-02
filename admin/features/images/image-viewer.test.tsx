import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageViewer } from "@/features/images/image-viewer";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const ID = "7c1e0000-0000-4000-8000-00000000a94f";
const fetchMock = vi.fn<typeof fetch>();
const revoke = vi.fn();

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const open = () =>
  render(
    <ImageViewer address={`/reports/${ID}/evidence`} returnTo={`/reports/${ID}`} name="Reported Photo" thing="Photo" />,
  );
const photo = () => new Response(new Blob(["x"], { type: "image/png" }));
const refuse = (status: number, code: string, headers = {}) =>
  fetchMock.mockResolvedValue(Response.json({ code }, { status, headers }));

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  URL.createObjectURL = vi.fn(() => "blob:photo");
  URL.revokeObjectURL = revoke;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("ImageViewer", () => {
  it("asks for nothing and names no address before the click", () => {
    const { container } = open();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.innerHTML).not.toMatch(/evidence|<img|<link/);
  });

  it("loads once on the click, and frees the photo when it is hidden", async () => {
    fetchMock.mockResolvedValue(photo());
    open();
    click("View Photo");
    const image = await screen.findByRole("img");
    expect(image.getAttribute("src")).toBe("blob:photo");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]).toMatchObject([
      `/reports/${ID}/evidence`,
      { method: "POST", cache: "no-store", redirect: "error" },
    ]);
    expect(revoke).not.toHaveBeenCalled();

    click("Hide Photo");
    expect(screen.queryByRole("img")).toBeNull();
    expect(revoke).toHaveBeenCalledWith("blob:photo");
  });

  it("frees the photo when the moderator leaves", async () => {
    fetchMock.mockResolvedValue(photo());
    const { unmount } = open();
    click("View Photo");
    await screen.findByRole("img");
    unmount();
    expect(revoke).toHaveBeenCalledWith("blob:photo");
  });

  it("stops the download on Cancel, and doesn't show it late", async () => {
    let finish: (response: Response) => void = () => {};
    fetchMock.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    open();
    click("View Photo");
    click("Cancel");
    expect(fetchMock.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    await act(async () => finish(photo()));
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("button", { name: "View Photo" })).toBeDefined();
  });

  it("counts down the rate limit before it lets anyone try again", async () => {
    vi.useFakeTimers();
    refuse(429, "RATE_LIMIT_EXCEEDED", { "retry-after": "42" });
    open();
    click("View Photo");
    await act(async () => vi.advanceTimersByTime(0));
    const button = screen.getByRole("button", { name: "View Photo" }) as HTMLButtonElement;
    expect(screen.getByText(/Wait 42 more seconds/)).toBeDefined();
    expect(button.disabled).toBe(true);
    await act(async () => vi.advanceTimersByTime(41_000));
    expect(screen.getByText(/Wait 1 more second\./)).toBeDefined();
    await act(async () => vi.advanceTimersByTime(1_000));
    expect(button.disabled).toBe(false);
  });

  it.each([
    [404, "EVIDENCE_NOT_AVAILABLE", "There Is No Photo"],
    [404, "NOT_FOUND", "There Is No Photo"],
    [403, "EVIDENCE_REPORT_CLOSED", "The Report Has Closed"],
    [403, "CANNOT_HANDLE_OWN_REPORT", "This Report Is About You"],
    [401, "UNAUTHORIZED", "Your Sign-In Ended"],
    [403, "PLATFORM_MODERATOR_ONLY", "You Can’t Open This"],
    [502, "TIMEOUT", "The Photo Didn’t Load"],
  ])("explains a %i %s", async (status, code, title) => {
    refuse(status, code);
    open();
    click("View Photo");
    expect(await screen.findByRole("heading", { name: title })).toBeDefined();
  });

  it("reloads the page for an image that is another one by now", async () => {
    refuse(409, "CHANGED_SINCE_SHOWN");
    open();
    click("View Photo");
    expect(await screen.findByRole("heading", { name: "The Photo Has Changed" })).toBeDefined();
    click("Reload Page");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("comes back to the page it is on after signing in again", async () => {
    refuse(401, "UNAUTHORIZED");
    open();
    click("View Photo");
    const link = await screen.findByRole("link", { name: "Sign In" });
    expect(decodeURIComponent(link.getAttribute("href")!)).toContain(`/reports/${ID}`);
  });

  it.each([
    [
      "the guard's empty 401",
      "Your Sign-In Ended",
      () => fetchMock.mockResolvedValue(new Response(null, { status: 401 })),
    ],
    ["no connection", "The Photo Didn’t Load", () => fetchMock.mockRejectedValue(new TypeError("failed"))],
  ])("explains %s", async (_name, title, arrange) => {
    arrange();
    open();
    click("View Photo");
    expect(await screen.findByRole("heading", { name: title })).toBeDefined();
  });

  it("says when the browser can't draw the photo, and lets go of it", async () => {
    fetchMock.mockResolvedValue(photo());
    open();
    click("View Photo");
    fireEvent.error(await screen.findByRole("img"));
    expect(screen.getByRole("heading", { name: "This Browser Can’t Show the Photo" })).toBeDefined();
    expect(revoke).toHaveBeenCalledWith("blob:photo");
  });
});
