import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeChoice } from "@/components/shell/theme-choice";

const save = vi.fn<typeof fetch>();
const radio = (name: string) => screen.getByRole<HTMLInputElement>("radio", { name });
const choose = (name: string) => act(async () => void fireEvent.click(radio(name)));

beforeEach(() => {
  vi.stubGlobal("fetch", save);
  save.mockResolvedValue(new Response(null, { status: 204 }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  save.mockReset();
  delete document.documentElement.dataset.theme;
});

describe("ThemeChoice", () => {
  it("starts from the theme the page came with", () => {
    document.documentElement.dataset.theme = "dark";
    render(<ThemeChoice />);
    expect(screen.getByRole("group", { name: "Theme" })).toBeTruthy();
    expect(radio("Dark").checked).toBe(true);
  });

  it("changes the page at once and saves only the choice", async () => {
    render(<ThemeChoice />);
    expect(radio("System").checked).toBe(true);

    await choose("Dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(radio("Dark").checked).toBe(true);
    expect(save).toHaveBeenLastCalledWith("/theme", expect.objectContaining({ method: "POST", body: "dark" }));

    await choose("System");
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(save).toHaveBeenLastCalledWith("/theme", expect.objectContaining({ body: "system" }));
  });

  it("keeps the colors and says so when it can't be saved", async () => {
    save.mockResolvedValue(new Response(null, { status: 401 }));
    render(<ThemeChoice />);
    await choose("Dark");
    expect(screen.getByRole("alert").textContent).toContain("couldn’t be saved");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("stops saving a choice that was replaced", async () => {
    save.mockImplementation(
      (_, init) =>
        new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error()))),
    );
    render(<ThemeChoice />);
    await choose("Light");
    const first = save.mock.lastCall?.[1]?.signal;
    save.mockResolvedValue(new Response(null, { status: 204 }));
    await choose("Dark");
    expect(first?.aborted).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
