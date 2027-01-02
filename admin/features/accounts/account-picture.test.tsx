import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountPicture } from "@/features/accounts/account-picture";
import { removePicture } from "@/features/accounts/actions";
import { stubDialog, typeWord } from "@/testing/stub-dialog";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/toast", () => ({ useToast: () => toast }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/features/accounts/actions", () => ({ removePicture: vi.fn() }));

const fetchMock = vi.fn<typeof fetch>();
const removal = { warnings: [], consequences: ["The picture is deleted for everyone."], finalWord: "petra.lund" };
const card = (pictureVersion: string | null, isOwn = false) => (
  <AccountPicture
    userId="a1"
    pictureVersion={pictureVersion}
    person="Petra Lund (@petra.lund)"
    name="@petra.lund"
    removal={isOwn ? null : removal}
  />
);
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const button = (name: string) => screen.queryByRole("button", { name });
const dialog = () => within(screen.getByRole("dialog"));
const confirm = () => act(async () => void fireEvent.click(dialog().getByRole("button", { name: "Remove Picture" })));

beforeAll(stubDialog);
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  URL.createObjectURL = vi.fn(() => "blob:picture");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("AccountPicture", () => {
  it("loads the picture only on a click, and closes it when they have another one", async () => {
    fetchMock.mockResolvedValue(new Response(new Blob(["x"], { type: "image/png" })));
    const { rerender } = render(card("v&1"));
    expect(fetchMock).not.toHaveBeenCalled();
    click("View Picture");
    expect((await screen.findByRole("img", { name: "The profile picture" })).getAttribute("src")).toBe("blob:picture");
    expect(fetchMock.mock.calls[0]).toMatchObject(["/accounts/a1/picture?version=v%261", { method: "POST" }]);

    rerender(card("v2"));
    expect(screen.queryByRole("img")).toBeNull();
    expect(button("View Picture")).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("removes it only once the username is typed, and only the one the page knew of", async () => {
    vi.mocked(removePicture).mockResolvedValue(null);
    const { rerender } = render(card("v1"));
    click("Remove Picture");
    expect(dialog().getByText(/Petra Lund \(@petra\.lund\)/)).toBeDefined();
    await confirm();
    expect(removePicture).not.toHaveBeenCalled();
    rerender(card("v2"));
    typeWord("petra.lund");
    await confirm();
    expect(removePicture).toHaveBeenCalledExactlyOnceWith({ userId: "a1", pictureVersion: "v1" });
    expect(toast).toHaveBeenCalledExactlyOnceWith({ message: "@petra.lund has no profile picture now." });

    rerender(card(null));
    expect(button("Remove Picture")).toBeNull();
    expect(document.activeElement!.textContent).toContain("The account has no profile picture.");
  });

  it("keeps the dialog open and says why when it is refused", async () => {
    vi.mocked(removePicture).mockResolvedValue({ message: "This has changed.", next: "reload" });
    render(card("v1"));
    click("Remove Picture");
    typeWord("petra.lund");
    await confirm();
    expect(dialog().getByText("This has changed.")).toBeDefined();
    expect(toast).not.toHaveBeenCalled();
  });

  it("offers nothing to open or remove without a picture, and no removal of their own", () => {
    render(card(null));
    expect(screen.queryAllByRole("button")).toEqual([]);
    cleanup();
    render(card("v1", true));
    expect(button("View Picture")).not.toBeNull();
    expect(button("Remove Picture")).toBeNull();
    expect(screen.getByText(/Change your picture in the app/)).toBeDefined();
  });
});
