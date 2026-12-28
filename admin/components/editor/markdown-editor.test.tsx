import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarkdownEditor } from "@/components/editor/markdown-editor";

const people = [
  { handle: "dana", name: "Dana Okafor" },
  { handle: "sam.r", name: "Sam Reyes" },
];

const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());

const Example = () => {
  const [value, setValue] = useState("");
  return (
    <form onSubmit={onSubmit}>
      <MarkdownEditor label="Comment" value={value} onChange={setValue} people={people} maxLength={100} />
    </form>
  );
};

const area = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Comment" });
const type = (value: string) => fireEvent.change(area(), { target: { value } });
const press = (key: string, more = {}) => fireEvent.keyDown(area(), { key, ...more });
const options = () => screen.queryAllByRole("option").map(({ textContent }) => textContent);

afterEach(() => {
  cleanup();
  onSubmit.mockClear();
});

describe("MarkdownEditor", () => {
  it("formats what is selected and leaves it selected", () => {
    render(<Example />);
    type("save 100 photos");
    area().setSelectionRange(5, 8);
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(area().value).toBe("save **100** photos");
    expect(area().value.slice(area().selectionStart, area().selectionEnd)).toBe("100");
    expect(document.activeElement).toBe(area());
  });

  it("offers people after an @, and writes the one chosen by keyboard", () => {
    render(<Example />);
    type("Look, @");
    expect(options()).toEqual(["Dana Okafor@dana", "Sam Reyes@sam.r"]);
    press("ArrowDown");
    expect(area().getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[1]!.id);
    press("Enter");
    expect(area().value).toBe("Look, @sam.r ");
    expect(options()).toEqual([]);
  });

  it("writes the one chosen by mouse, and Escape closes the list", () => {
    render(<Example />);
    type("@d");
    press("Escape");
    expect(options()).toEqual([]);
    type("@da");
    fireEvent.mouseDown(screen.getByRole("option"));
    expect(area().value).toBe("@dana ");
  });

  it("sends the form on Command or Control and Enter only", () => {
    render(<Example />);
    type("Done");
    press("Enter");
    expect(onSubmit).not.toHaveBeenCalled();
    press("Enter", { metaKey: true });
    press("Enter", { ctrlKey: true });
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("has one Tab stop in the toolbar, and arrow keys inside it", () => {
    render(<Example />);
    const buttons = screen.getAllByRole("button");
    expect(buttons.filter(({ tabIndex }) => tabIndex === 0)).toHaveLength(1);
    buttons[0]!.focus();
    fireEvent.keyDown(buttons[0]!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Link" }));
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Heading" }));
  });
});
