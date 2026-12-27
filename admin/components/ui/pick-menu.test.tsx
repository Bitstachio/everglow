import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PickMenu } from "@/components/ui/pick-menu";
import { openPopover, stubPopover } from "@/testing/stub-popover";

const optionsOf = (...names: string[]) => names.map((name) => ({ value: name, label: name }));
const people = Array.from({ length: 12 }, (_, n) => `Person ${n + 1}`);

const Menu = ({ start, onPick, ...rest }: Partial<ComponentProps<typeof PickMenu>> & { start: string[] }) => {
  const [chosen, setChosen] = useState(start);
  return (
    <PickMenu
      label="Status"
      value={chosen.join(", ")}
      options={optionsOf("Backlog", "Todo", "In Progress", "In Review", "Done")}
      className=""
      {...rest}
      chosen={chosen}
      onPick={(value) => {
        onPick?.(value);
        const others = chosen.filter((other) => other !== value);
        setChosen(rest.isMultiple ? (chosen.includes(value) ? others : [...chosen, value]) : [value]);
      }}
    >
      {chosen.join(", ")}
    </PickMenu>
  );
};

const button = () => screen.getByRole("button");
const open = () => openPopover(button());
const press = (...keys: string[]) => keys.forEach((key) => fireEvent.keyDown(document.activeElement!, { key }));
const pointedAt = () =>
  document.getElementById(document.activeElement!.getAttribute("aria-activedescendant")!)?.textContent;
const names = () => screen.queryAllByRole("option").map((option) => option.textContent);

beforeAll(stubPopover);
afterEach(cleanup);

describe("PickMenu", () => {
  it("says what it is and what is chosen, and draws no options until it opens", async () => {
    render(<Menu start={["Todo"]} />);
    expect(button().getAttribute("aria-label")).toBe("Status: Todo");
    expect(screen.queryByRole("listbox")).toBeNull();
    await open();
    expect(document.activeElement).toBe(screen.getByRole("listbox", { name: "Status" }));
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("Todo");
    expect(pointedAt()).toBe("Todo");
  });

  it("closes with a pick and gives the focus back", async () => {
    const onPick = vi.fn();
    render(<Menu start={["Todo"]} onPick={onPick} />);
    await open();
    fireEvent.click(screen.getByRole("option", { name: "Done" }));
    expect(onPick).toHaveBeenCalledExactlyOnceWith("Done");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(button());
  });

  it("goes through the options with the arrows, and around at the ends", async () => {
    render(<Menu start={["Todo"]} />);
    await open();
    press("ArrowDown");
    expect(pointedAt()).toBe("In Progress");
    press("End", "ArrowDown");
    expect(pointedAt()).toBe("Backlog");
    press("ArrowUp");
    expect(pointedAt()).toBe("Done");
    press("Home", " ");
    expect(button().textContent).toBe("Backlog");
  });

  it("finds an option by its first letters", async () => {
    render(<Menu start={["Backlog"]} />);
    await open();
    press("i");
    expect(pointedAt()).toBe("In Progress");
    press("i");
    expect(pointedAt()).toBe("In Review");
    press(..."n p");
    // "iin p" is nothing, so it stays.
    expect(pointedAt()).toBe("In Review");
  });

  it("finds one by a word with a space in it", async () => {
    render(<Menu start={["Backlog"]} />);
    await open();
    press(..."in r");
    expect(pointedAt()).toBe("In Review");
    expect(screen.getByRole("listbox")).toBeDefined();
  });

  it("stays open while several are picked, and takes one away again", async () => {
    render(<Menu start={["Todo"]} isMultiple />);
    await open();
    fireEvent.click(screen.getByRole("option", { name: "Done" }));
    fireEvent.click(screen.getByRole("option", { name: "Todo" }));
    expect(screen.getByRole("listbox").getAttribute("aria-multiselectable")).toBe("true");
    expect(screen.getAllByRole("option", { selected: true }).map((option) => option.textContent)).toEqual(["Done"]);
    expect(button().textContent).toBe("Done");
  });

  it("goes on with Tab", async () => {
    render(<Menu start={["Todo"]} />);
    await open();
    press("Tab");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(button());
  });
});

describe("a long list", () => {
  it("has a search, and Enter picks the first match", async () => {
    render(<Menu start={["Person 3"]} options={optionsOf(...people)} />);
    await open();
    const search = screen.getByRole("combobox", { name: "Status" });
    expect(document.activeElement).toBe(search);
    expect(pointedAt()).toBe("Person 3");
    fireEvent.change(search, { target: { value: "12 PERS" } });
    expect(names()).toEqual(["Person 12"]);
    press("Enter");
    expect(button().textContent).toBe("Person 12");
  });

  it("says when nothing matches, and picks nothing", async () => {
    const onPick = vi.fn();
    render(<Menu start={["Person 3"]} options={optionsOf(...people)} onPick={onPick} />);
    await open();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zzz" } });
    expect(screen.getByRole("status").textContent).toBe("Nothing found");
    press("ArrowDown", "Enter");
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe("options from the server", () => {
  const answer = async (ms = 250) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

  it("stand behind the chosen ones, which stay when they are taken away", async () => {
    const find = vi.fn(async () => optionsOf("EV-1", "EV-2"));
    render(<Menu start={["EV-2"]} options={optionsOf("EV-2")} isMultiple find={find} />);
    await open();
    await answer(20);
    expect(names()).toEqual(["EV-2", "EV-1"]);
    press("Enter");
    expect(button().textContent).toBe("");
    expect(names()).toEqual(["EV-2", "EV-1"]);
  });

  it("belong to what was typed last, however late an older answer comes", async () => {
    const answers: Record<string, () => void> = {};
    const find = (text: string) =>
      new Promise<ReturnType<typeof optionsOf>>((resolve) => (answers[text] = () => resolve(optionsOf(`for ${text}`))));
    render(<Menu start={[]} options={[]} find={find} />);
    await open();
    for (const text of ["old", "new"]) {
      fireEvent.change(screen.getByRole("combobox"), { target: { value: text } });
      await answer();
    }
    expect(screen.getByRole("status").textContent).toBe("Searching…");
    await act(async () => answers.new!());
    await act(async () => answers.old!());
    expect(names()).toEqual(["for new"]);
  });

  it("are not picked with Enter while they belong to what was typed before", async () => {
    const onPick = vi.fn();
    const find = async (text: string) => (text ? optionsOf("EV-409") : optionsOf("EV-1", "EV-409"));
    render(<Menu start={[]} options={[]} find={find} onPick={onPick} />);
    await open();
    await answer(20);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "409" } });
    press("Enter");
    expect(onPick).not.toHaveBeenCalled();
    await answer();
    press("Enter");
    expect(onPick).toHaveBeenCalledExactlyOnceWith("EV-409");
  });

  it("name one that can't be picked with the reason, and offer no other in its place", async () => {
    const onPick = vi.fn();
    const asked = { value: "EV-9", label: "EV-9 Mine", cannot: "This is the issue itself." };
    render(<Menu start={[]} options={[]} find={async () => [asked, ...optionsOf("EV-10")]} onPick={onPick} />);
    await open();
    const option = await screen.findByRole("option", { name: "EV-9 Mine. This is the issue itself." });
    expect(option.getAttribute("aria-disabled")).toBe("true");
    expect(pointedAt()).toContain("EV-9");
    press("Enter");
    fireEvent.click(option);
    expect(onPick).not.toHaveBeenCalled();
    press("ArrowDown", "Enter");
    expect(onPick).toHaveBeenCalledExactlyOnceWith("EV-10");
  });

  it("says when there was no answer", async () => {
    render(<Menu start={[]} options={[]} find={async () => null} />);
    await open();
    await answer(20);
    expect(screen.getByRole("status").textContent).toContain("Couldn’t search");
  });
});
