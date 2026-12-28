import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CopyId } from "@/components/ui/copy-id";

const ID = "7c1e0000-0000-4000-8000-00000000a94f";
const writeText = vi.fn();

const copy = () => {
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  render(<CopyId id={ID} of="Report" />);
  fireEvent.click(screen.getByRole("button", { name: "Copy Report ID" }));
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CopyId", () => {
  it("shows a short ID and copies all of it", async () => {
    writeText.mockResolvedValue(undefined);
    copy();
    expect(screen.getByText("7c1e…a94f")).toBeDefined();
    expect(await screen.findByText("Copied")).toBeDefined();
    expect(writeText).toHaveBeenCalledWith(ID);
  });

  it("shows all of it when the browser won't copy", async () => {
    writeText.mockRejectedValue(new Error("not allowed"));
    copy();
    expect(await screen.findByText(ID)).toBeDefined();
  });
});
